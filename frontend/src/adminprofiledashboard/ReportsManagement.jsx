import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import {
  getComplaintMapPinType,
  isComplaintAwaitingVerification,
  isComplaintReworkRequested,
} from "../components/maps/complaintMapMarker";
import logo from "../assets/logo.jpeg";
import "./ReportsManagement.css";
import {
  fetchDashboard,
  getStoredUser,
  getUserId,
} from "../utils/dashboardApi";

const REPORT_PERIODS = [
  { id: "daily", titleKey: "daily_title", icon: "📊" },
  { id: "weekly", titleKey: "weekly_title", icon: "🗓️" },
  { id: "monthly", titleKey: "monthly_title", icon: "📅" },
];

const STATUS_FILTERS = [
  { value: "all", labelKey: "filter_all" },
  { value: "new", labelKey: "filter_new" },
  { value: "assigned", labelKey: "filter_assigned" },
  { value: "resolved", labelKey: "filter_resolved" },
  { value: "rejected", labelKey: "filter_rejected" },
];

const toLocalDateInputValue = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const getInitialFilters = () => {
  const today = new Date();
  const todayValue = toLocalDateInputValue(today);
  const monday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - ((today.getDay() + 6) % 7)
  );
  const sunday = new Date(
    monday.getFullYear(),
    monday.getMonth(),
    monday.getDate() + 6
  );
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);

  return {
    daily: {
      status: "all",
      from: todayValue,
      to: todayValue,
    },
    weekly: {
      status: "all",
      from: toLocalDateInputValue(monday),
      to: toLocalDateInputValue(sunday),
    },
    monthly: {
      status: "all",
      from: toLocalDateInputValue(monthStart),
      to: toLocalDateInputValue(monthEnd),
    },
  };
};

const getComplaintDate = (complaint) => {
  const rawDate = String(complaint.date || complaint.createdAt || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return rawDate;

  const parsedDate = new Date(rawDate);
  if (Number.isNaN(parsedDate.getTime())) return "";
  return toLocalDateInputValue(parsedDate);
};

const matchesStatusFilter = (complaint, status) => {
  if (status === "all") return true;
  if (status === "new") {
    return String(complaint.status || "").trim().toLowerCase() === "new";
  }
  if (status === "rejected") return isComplaintReworkRequested(complaint);
  if (status === "resolved") {
    return getComplaintMapPinType(complaint) === "resolved";
  }
  if (status === "assigned") {
    return getComplaintMapPinType(complaint) === "assigned" &&
      !isComplaintAwaitingVerification(complaint) &&
      !isComplaintReworkRequested(complaint);
  }
  return false;
};

const getLocalizedStatus = (status, translate) => {
  const keyByStatus = {
    new: "status_new",
    pending: "status_pending",
    assigned: "status_assigned",
    resolved: "status_resolved",
    rejected: "status_rejected",
    closed: "status_closed",
    verified: "status_verified",
    submitted: "status_submitted",
    "under verification": "status_under_verification",
    "under review": "status_under_review",
    "under action": "status_under_action",
    "in progress": "status_in_progress",
  };
  const normalizedStatus = String(status || "").trim().toLowerCase();
  const translationKey = keyByStatus[normalizedStatus];
  return translationKey
    ? translate(`reports.${translationKey}`)
    : String(status || "—");
};

const getLocalizedPriority = (priority, translate) => {
  const normalizedPriority = String(priority || "").trim().toLowerCase();
  const translationKey = {
    critical: "priority_critical",
    urgent: "priority_urgent",
    normal: "priority_normal",
  }[normalizedPriority];

  return translationKey
    ? translate(`reports.${translationKey}`)
    : String(priority || "—");
};

const getComplaintLocation = (complaint) => {
  if (typeof complaint.location === "string") return complaint.location || "—";
  return complaint.location?.address || complaint.location?.name || "—";
};

const getComplaintRows = (complaints, translate) => complaints.map((complaint) => [
  complaint.complaintNumber || complaint.id || complaint._id || "—",
  getComplaintDate(complaint) || "—",
  complaint.category || complaint.issueType || complaint.issue || "—",
  getComplaintLocation(complaint),
  getLocalizedPriority(complaint.priority, translate),
  getLocalizedStatus(complaint.status, translate),
  complaint.assignedStaff || translate("reports.unassigned"),
]);

const hasValidMapCoordinates = (complaint) => {
  const latitude = complaint?.lat ?? complaint?.coordinates?.latitude;
  const longitude = complaint?.lng ?? complaint?.coordinates?.longitude;
  return latitude !== null &&
    latitude !== undefined &&
    latitude !== "" &&
    longitude !== null &&
    longitude !== undefined &&
    longitude !== "" &&
    Number.isFinite(Number(latitude)) &&
    Number.isFinite(Number(longitude)) &&
    Number(latitude) >= -90 &&
    Number(latitude) <= 90 &&
    Number(longitude) >= -180 &&
    Number(longitude) <= 180;
};

const getReportHomeUrl = () => new URL("/", window.location.origin).toString();

const getComplaintMapUrl = (complaint) => {
  const complaintId = complaint?.id || complaint?._id || complaint?.complaintNumber;
  if (!complaintId) return "";

  const url = new URL("/admindashboard", window.location.origin);
  url.searchParams.set("complaintId", String(complaintId));
  url.hash = "map-dashboard";
  return url.toString();
};

const getComplaintCellLinkUrl = (complaint, columnIndex) => {
  if (columnIndex !== 0 && columnIndex !== 3) return "";
  if (columnIndex === 3 && !hasValidMapCoordinates(complaint)) return "";
  return getComplaintMapUrl(complaint);
};

const formatDateForReport = (dateValue, language) => {
  if (!dateValue) return "";
  const date = new Date(`${dateValue}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? dateValue
    : date.toLocaleDateString(language);
};

const getDateRangeLabel = (filter, translate, language) => {
  const from = formatDateForReport(filter.from, language);
  const to = formatDateForReport(filter.to, language);
  if (from && to && from === to) return from;
  if (from && to) return `${from} – ${to}`;
  if (from) return `${translate("reports.date_from")}: ${from}`;
  if (to) return `${translate("reports.date_to")}: ${to}`;
  return translate("reports.any_date");
};

const appendTextElement = (parent, tagName, text, styles = {}) => {
  const element = document.createElement(tagName);
  element.textContent = text;
  Object.assign(element.style, styles);
  parent.appendChild(element);
  return element;
};

const loadReportLogoDataUrl = async () => {
  const response = await fetch(logo);
  if (!response.ok) {
    throw new Error(`Could not load the MyRoad India logo (${response.status})`);
  }
  const logoBlob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read the MyRoad India logo"));
      }
    };
    reader.onerror = () => {
      reject(reader.error || new Error("Could not read the MyRoad India logo"));
    };
    reader.readAsDataURL(logoBlob);
  });
};

const createMarathiPdf = async ({
  reportTitle,
  rangeLabel,
  statusLabel,
  complaints,
  rows,
  headers,
  translate,
}) => {
  const doc = new jsPDF({ orientation: "landscape" });
  const margin = 5;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  const contentHeight = pageHeight - margin * 2;
  const rowsPerPage = 16;
  const tableRows = rows.length
    ? rows
    : [[translate("reports.no_complaints"), "", "", "", "", "", ""]];
  const pageCount = Math.ceil(tableRows.length / rowsPerPage);
  const logoDataUrl = await loadReportLogoDataUrl();
  const homeUrl = getReportHomeUrl();

  await document.fonts.ready;
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const reportId = `rm-marathi-pdf-content-${pageIndex}`;
    const printableReport = document.createElement("div");
    printableReport.id = reportId;
    printableReport.lang = "mr";
    Object.assign(printableReport.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "1100px",
      padding: "16px",
      boxSizing: "border-box",
      visibility: "hidden",
      background: "#ffffff",
      color: "#0b2447",
      fontFamily: '"Noto Sans Devanagari", "Nirmala UI", sans-serif',
      fontSize: "16px",
    });

    const tricolorStripe = document.createElement("div");
    Object.assign(tricolorStripe.style, {
      display: "flex",
      flexDirection: "column",
      margin: "-16px -16px 14px",
    });
    [
      ["10px", "#e67e22"],
      ["4px", "#ffffff"],
      ["5px", "#176b43"],
    ].forEach(([height, background]) => {
      const stripe = document.createElement("div");
      Object.assign(stripe.style, { height, background });
      tricolorStripe.appendChild(stripe);
    });
    printableReport.appendChild(tricolorStripe);

    const reportHeader = document.createElement("div");
    Object.assign(reportHeader.style, {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "18px",
      marginBottom: "18px",
    });
    const identity = document.createElement("div");
    Object.assign(identity.style, {
      display: "flex",
      alignItems: "center",
      gap: "14px",
      minWidth: "0",
    });
    const logoImage = document.createElement("img");
    logoImage.src = logoDataUrl;
    logoImage.alt = "MyRoad India";
    logoImage.dataset.pdfLinkUrl = homeUrl;
    Object.assign(logoImage.style, {
      width: "92px",
      height: "92px",
      objectFit: "contain",
      flexShrink: "0",
    });
    await logoImage.decode();
    identity.appendChild(logoImage);
    const identityText = document.createElement("div");
    appendTextElement(identityText, "h1", "GRAM PANCHAYAT HINJAWADI", {
      margin: "0 0 6px",
      color: "#173653",
      fontSize: "24px",
      lineHeight: "1.2",
    });
    appendTextElement(
      identityText,
      "p",
      "MyRoad India · हिंजवडी, पुणे",
      { margin: "0", color: "#607184", fontSize: "16px" }
    );
    identity.appendChild(identityText);
    reportHeader.appendChild(identity);

    const reportSummary = document.createElement("div");
    Object.assign(reportSummary.style, {
      width: "320px",
      flexShrink: "0",
      boxSizing: "border-box",
      padding: "10px 12px",
      border: "1px solid #d6dee6",
      background: "#f4f7fa",
      color: "#263746",
      lineHeight: "1.35",
      overflowWrap: "anywhere",
    });
    appendTextElement(reportSummary, "p", translate("reports.pdf_title"), {
      margin: "0 0 3px",
      color: "#607184",
      fontSize: "13px",
      fontWeight: "600",
    });
    appendTextElement(reportSummary, "h2", reportTitle, {
      margin: "0 0 5px",
      color: "#173653",
      fontSize: "19px",
    });
    appendTextElement(
      reportSummary,
      "p",
      `${translate("reports.report_period")}: ${rangeLabel}`,
      { margin: "3px 0", fontSize: "13px" }
    );
    appendTextElement(
      reportSummary,
      "p",
      `${translate("reports.status")}: ${statusLabel}`,
      { margin: "3px 0", fontSize: "13px" }
    );
    appendTextElement(
      reportSummary,
      "p",
      `${translate("reports.total_complaints")}: ${rows.length}`,
      { margin: "3px 0 0", fontSize: "13px" }
    );
    reportHeader.appendChild(reportSummary);
    printableReport.appendChild(reportHeader);

    const table = document.createElement("table");
    Object.assign(table.style, {
      width: "100%",
      borderCollapse: "collapse",
      tableLayout: "fixed",
      fontSize: "14px",
    });
    const columnWidths = ["20%", "10%", "20%", "18%", "9%", "12%", "11%"];
    const columnGroup = document.createElement("colgroup");
    columnWidths.forEach((width) => {
      const column = document.createElement("col");
      column.style.width = width;
      columnGroup.appendChild(column);
    });
    table.appendChild(columnGroup);
    const head = document.createElement("thead");
    const headerRow = document.createElement("tr");
    headers.forEach((header) => {
      const cell = document.createElement("th");
      cell.textContent = header;
      Object.assign(cell.style, {
        padding: "7px 7px",
        border: "1px solid #cbd5e1",
        background: "#0b2447",
        color: "#ffffff",
        textAlign: "left",
      });
      headerRow.appendChild(cell);
    });
    head.appendChild(headerRow);
    table.appendChild(head);

    const body = document.createElement("tbody");
    tableRows
      .slice(pageIndex * rowsPerPage, (pageIndex + 1) * rowsPerPage)
      .forEach((row, pageRowIndex) => {
        const tableRow = document.createElement("tr");
        const complaint = complaints[pageIndex * rowsPerPage + pageRowIndex];
        row.forEach((value, columnIndex) => {
          const cell = document.createElement("td");
          const textValue = String(value ?? "");
          cell.textContent =
            columnIndex === 2 && textValue
              ? translate(textValue, { defaultValue: textValue })
              : textValue;
          Object.assign(cell.style, {
            padding: "6px 7px",
            border: "1px solid #cbd5e1",
            color: "#1e293b",
            overflowWrap: "anywhere",
          });
          const linkUrl = getComplaintCellLinkUrl(complaint, columnIndex);
          if (linkUrl) {
            cell.dataset.pdfLinkUrl = linkUrl;
            cell.style.color = "#1d4ed8";
          }
          tableRow.appendChild(cell);
        });
        body.appendChild(tableRow);
      });
    table.appendChild(body);
    printableReport.appendChild(table);
    document.body.appendChild(printableReport);

    try {
      const canvas = await html2canvas(printableReport, {
        scale: 1.5,
        useCORS: true,
        backgroundColor: "#ffffff",
        windowWidth: 1100,
        onclone: (clonedDocument) => {
          const clonedReport = clonedDocument.getElementById(reportId);
          if (clonedReport) clonedReport.style.visibility = "visible";
        },
      });
      const imageScale = Math.min(
        contentWidth / canvas.width,
        contentHeight / canvas.height
      );
      if (pageIndex > 0) doc.addPage();
      doc.addImage(
        canvas.toDataURL("image/jpeg", 0.98),
        "JPEG",
        margin,
        margin,
        canvas.width * imageScale,
        canvas.height * imageScale
      );
      const reportBounds = printableReport.getBoundingClientRect();
      const cssToPdfScale =
        imageScale * (canvas.width / printableReport.offsetWidth);
      printableReport
        .querySelectorAll("[data-pdf-link-url]")
        .forEach((element) => {
          const bounds = element.getBoundingClientRect();
          doc.link(
            margin + (bounds.left - reportBounds.left) * cssToPdfScale,
            margin + (bounds.top - reportBounds.top) * cssToPdfScale,
            bounds.width * cssToPdfScale,
            bounds.height * cssToPdfScale,
            { url: element.dataset.pdfLinkUrl }
          );
        });
    } finally {
      printableReport.remove();
    }
  }

  return doc;
};

const ReportsManagement = ({ onBack }) => {
  const { t, i18n } = useTranslation();
  const [complaints, setComplaints] = useState([]);
  const [filters, setFilters] = useState(getInitialFilters);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState({ type: "", text: "" });
  const [busyAction, setBusyAction] = useState("");

  useEffect(() => {
    let active = true;

    fetchDashboard("admin", getUserId(getStoredUser()))
      .then((dashboard) => {
        if (active) {
          setComplaints(
            Array.isArray(dashboard.complaints) ? dashboard.complaints : []
          );
        }
      })
      .catch((error) => {
        console.error("Failed to load complaint reports:", error);
        if (active) setLoadError(t("reports.load_error"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [t]);

  const filteredReports = useMemo(() => Object.fromEntries(
    REPORT_PERIODS.map(({ id }) => {
      const filter = filters[id];
      const validRange = !filter.from || !filter.to || filter.from <= filter.to;
      const matchingComplaints = validRange
        ? complaints.filter((complaint) => {
            const complaintDate = getComplaintDate(complaint);
            return (
              (!filter.from || (complaintDate && complaintDate >= filter.from)) &&
              (!filter.to || (complaintDate && complaintDate <= filter.to)) &&
              matchesStatusFilter(complaint, filter.status)
            );
          })
        : [];
      return [id, matchingComplaints];
    })
  ), [complaints, filters]);

  const showMessage = (type, text) => {
    setMessage({ type, text });
    window.setTimeout(() => setMessage({ type: "", text: "" }), 3500);
  };

  const updateFilter = (periodId, field, value) => {
    setFilters((current) => ({
      ...current,
      [periodId]: {
        ...current[periodId],
        [field]: value,
      },
    }));
  };

  const updateDailyDate = (value) => {
    setFilters((current) => ({
      ...current,
      daily: {
        ...current.daily,
        from: value,
        to: value,
      },
    }));
  };

  const getExportContext = (periodId, language) => {
    const translate = i18n.getFixedT(language);
    const period = REPORT_PERIODS.find((item) => item.id === periodId);
    const filter = filters[periodId];
    const complaints = filteredReports[periodId];
    const rows = getComplaintRows(complaints, translate);
    const headers = [
      translate("reports.complaint_id"),
      translate("reports.date"),
      translate("reports.category"),
      translate("reports.area"),
      translate("reports.priority"),
      translate("reports.status"),
      translate("reports.staff"),
    ];

    return {
      translate,
      period,
      filter,
      complaints,
      rows,
      headers,
      reportTitle: translate(`reports.${period.titleKey}`),
      rangeLabel: getDateRangeLabel(filter, translate, language),
      statusLabel: translate(
        `reports.${STATUS_FILTERS.find((item) => item.value === filter.status).labelKey}`
      ),
    };
  };

  const createPdf = async (periodId, language) => {
    const context = getExportContext(periodId, language);
    if (language === "mr") {
      return createMarathiPdf(context);
    }

    const {
      translate,
      complaints,
      rows,
      headers,
      reportTitle,
      rangeLabel,
      statusLabel,
    } = context;
    const doc = new jsPDF({ orientation: "landscape" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const logoDataUrl = await loadReportLogoDataUrl();

    doc.setFillColor(230, 126, 34);
    doc.rect(0, 0, pageWidth, 3, "F");
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 3, pageWidth, 1.2, "F");
    doc.setFillColor(23, 107, 67);
    doc.rect(0, 4.2, pageWidth, 2.4, "F");

    doc.addImage(logoDataUrl, "JPEG", 12, 10, 28, 28);
    doc.link(12, 10, 28, 28, { url: getReportHomeUrl() });
    doc.setTextColor(23, 54, 83);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text("GRAM PANCHAYAT HINJAWADI", 45, 20);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(96, 113, 132);
    doc.setFontSize(9);
    doc.text("MyRoad India · Hinjawadi, Pune", 45, 27);

    const summaryX = pageWidth - 14 - 100;
    doc.setFillColor(244, 247, 250);
    doc.setDrawColor(214, 222, 230);
    doc.roundedRect(summaryX, 9, 100, 38, 1.5, 1.5, "FD");
    doc.setFont("helvetica", "normal");
    doc.setTextColor(96, 113, 132);
    doc.setFontSize(7);
    doc.text(translate("reports.pdf_title"), summaryX + 4, 14);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(23, 54, 83);
    doc.setFontSize(9);
    doc.text(reportTitle, summaryX + 4, 20);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(38, 55, 70);
    doc.setFontSize(7);
    doc.text(
      `${translate("reports.report_period")}: ${rangeLabel}`,
      summaryX + 4,
      26
    );
    doc.text(
      `${translate("reports.status")}: ${statusLabel}`,
      summaryX + 4,
      32
    );
    doc.text(
      `${translate("reports.total_complaints")}: ${rows.length}`,
      summaryX + 4,
      38
    );

    autoTable(doc, {
      startY: 54,
      head: [headers],
      body: rows.length
        ? rows
        : [[translate("reports.no_complaints"), "", "", "", "", "", ""]],
      theme: "grid",
      margin: { left: 14, right: 14, bottom: 14 },
      styles: {
        font: "helvetica",
        fontSize: 8,
        cellPadding: 3,
        overflow: "linebreak",
      },
      headStyles: {
        fillColor: [11, 36, 71],
        textColor: 255,
        fontStyle: "bold",
      },
      alternateRowStyles: { fillColor: [241, 245, 249] },
      didParseCell: (data) => {
        if (data.section !== "body") return;
        const linkUrl = getComplaintCellLinkUrl(
          complaints[data.row.index],
          data.column.index
        );
        if (linkUrl) {
          data.cell.styles.textColor = [29, 78, 216];
          data.cell.styles.fontStyle = "bold";
        }
      },
      didDrawCell: (data) => {
        if (data.section !== "body") return;
        const linkUrl = getComplaintCellLinkUrl(
          complaints[data.row.index],
          data.column.index
        );
        if (linkUrl) {
          doc.link(data.cell.x, data.cell.y, data.cell.width, data.cell.height, {
            url: linkUrl,
          });
        }
      },
    });

    const pageCount = doc.internal.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      doc.setPage(page);
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        translate("reports.footer_text"),
        pageWidth / 2,
        pageHeight - 7,
        { align: "center" }
      );
    }

    return doc;
  };

  const getFileName = (periodId, filter, language, extension) =>
    `myroad-${periodId}-${filter.from || "any"}-to-${filter.to || "any"}-${language}.${extension}`;

  const downloadPdf = async (periodId, language) => {
    const actionId = `${periodId}-pdf-${language}`;
    setBusyAction(actionId);
    try {
      const doc = await createPdf(periodId, language);
      doc.save(getFileName(periodId, filters[periodId], language, "pdf"));
      showMessage("success", t("reports.pdf_success"));
    } catch (error) {
      console.error("Failed to generate complaint PDF:", error);
      showMessage("error", t("reports.export_error"));
    } finally {
      setBusyAction("");
    }
  };

  const downloadExcel = (periodId, language) => {
    const actionId = `${periodId}-excel-${language}`;
    setBusyAction(actionId);
    try {
      const context = getExportContext(periodId, language);
      const workbook = XLSX.utils.book_new();
      const summarySheet = XLSX.utils.aoa_to_sheet([
        [context.translate("reports.pdf_title")],
        [context.translate("reports.pdf_report_type"), context.reportTitle],
        [context.translate("reports.report_period"), context.rangeLabel],
        [context.translate("reports.status"), context.statusLabel],
        [
          context.translate("reports.total_complaints"),
          context.rows.length,
        ],
      ]);
      const complaintsSheet = XLSX.utils.aoa_to_sheet([
        context.headers,
        ...context.rows,
      ]);
      complaintsSheet["!cols"] = [
        { wch: 22 },
        { wch: 14 },
        { wch: 22 },
        { wch: 30 },
        { wch: 14 },
        { wch: 22 },
        { wch: 24 },
      ];
      if (context.rows.length) {
        complaintsSheet["!autofilter"] = {
          ref: `A1:G${context.rows.length + 1}`,
        };
      }

      XLSX.utils.book_append_sheet(
        workbook,
        summarySheet,
        context.translate("reports.sheet_summary").slice(0, 31)
      );
      XLSX.utils.book_append_sheet(
        workbook,
        complaintsSheet,
        context.translate("reports.sheet_complaints").slice(0, 31)
      );
      XLSX.writeFile(
        workbook,
        getFileName(periodId, filters[periodId], language, "xlsx")
      );
      showMessage("success", t("reports.excel_success"));
    } catch (error) {
      console.error("Failed to generate complaint Excel report:", error);
      showMessage("error", t("reports.export_error"));
    } finally {
      setBusyAction("");
    }
  };

  const shareReport = async (periodId) => {
    const language = String(i18n.resolvedLanguage || i18n.language || "en")
      .split("-")[0] === "mr"
      ? "mr"
      : "en";
    const actionId = `${periodId}-share`;
    setBusyAction(actionId);
    try {
      const context = getExportContext(periodId, language);
      const summary = [
        context.reportTitle,
        `${context.translate("reports.report_period")}: ${context.rangeLabel}`,
        `${context.translate("reports.status")}: ${context.statusLabel}`,
        `${context.translate("reports.total_complaints")}: ${context.rows.length}`,
      ].join("\n");
      const pdf = await createPdf(periodId, language);
      const file = new File(
        [pdf.output("blob")],
        getFileName(periodId, filters[periodId], language, "pdf"),
        { type: "application/pdf" }
      );

      if (typeof navigator.share === "function") {
        const shareData = { title: context.reportTitle, text: summary };
        if (
          typeof navigator.canShare === "function" &&
          navigator.canShare({ files: [file] })
        ) {
          shareData.files = [file];
        }
        await navigator.share(shareData);
        showMessage("success", t("reports.share_success"));
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary);
        showMessage("success", t("reports.share_summary_copied"));
      } else {
        throw new Error("Report sharing and clipboard are unavailable");
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
      console.error("Failed to share complaint report:", error);
      showMessage("error", t("reports.share_error"));
    } finally {
      setBusyAction("");
    }
  };

  return (
    <div className="rm-shell">
      <header className="rm-header">
        <button className="rm-back-btn" type="button" onClick={onBack}>
          {t("reports.back_to_dashboard")}
        </button>
        <div>
          <h2>{t("reports.title")}</h2>
          <p>{t("reports.subtitle")}</p>
        </div>
      </header>

      {message.text && (
        <div className={`rm-message ${message.type}`} role="status">
          {message.text}
        </div>
      )}
      {loadError && (
        <div className="rm-message error" role="alert">
          {loadError}
        </div>
      )}

      <div className="rm-grid">
        {REPORT_PERIODS.map((period) => {
          const filter = filters[period.id];
          const periodComplaints = filteredReports[period.id] || [];
          const invalidRange = Boolean(
            filter.from && filter.to && filter.from > filter.to
          );
          const actionDisabled = loading || invalidRange || Boolean(busyAction);

          return (
            <section className="rm-card" key={period.id}>
              <div className="rm-card-heading">
                <span className="rm-card-icon" aria-hidden="true">
                  {period.icon}
                </span>
                <h3>{t(`reports.${period.titleKey}`)}</h3>
              </div>

              <div className="rm-filters">
                <label className="rm-filter-field">
                  <span>{t("reports.status")}</span>
                  <select
                    value={filter.status}
                    onChange={(event) =>
                      updateFilter(period.id, "status", event.target.value)
                    }
                  >
                    {STATUS_FILTERS.map((statusFilter) => (
                      <option key={statusFilter.value} value={statusFilter.value}>
                        {t(`reports.${statusFilter.labelKey}`)}
                      </option>
                    ))}
                  </select>
                </label>

                {period.id === "daily" ? (
                  <label className="rm-filter-field">
                    <span>{t("reports.date")}</span>
                    <input
                      type="date"
                      value={filter.from}
                      onChange={(event) => updateDailyDate(event.target.value)}
                    />
                  </label>
                ) : (
                  <div className="rm-date-filters">
                    <label className="rm-filter-field">
                      <span>{t("reports.date_from")}</span>
                      <input
                        type="date"
                        value={filter.from}
                        onChange={(event) =>
                          updateFilter(period.id, "from", event.target.value)
                        }
                      />
                    </label>
                    <label className="rm-filter-field">
                      <span>{t("reports.date_to")}</span>
                      <input
                        type="date"
                        value={filter.to}
                        onChange={(event) =>
                          updateFilter(period.id, "to", event.target.value)
                        }
                      />
                    </label>
                  </div>
                )}
                {invalidRange && (
                  <p className="rm-filter-error" role="alert">
                    {t("reports.invalid_date_range")}
                  </p>
                )}
              </div>

              <p className="rm-result-count" aria-live="polite">
                {loading
                  ? t("reports.loading")
                  : t("reports.complaints_count", {
                      count: periodComplaints.length,
                    })}
              </p>

              <div className="rm-export-group">
                <h4>{t("reports.pdf_format")}</h4>
                <div className="rm-export-buttons">
                  <button
                    type="button"
                    disabled={actionDisabled}
                    onClick={() => downloadPdf(period.id, "en")}
                  >
                    {t("reports.download_pdf_english")}
                  </button>
                  <button
                    type="button"
                    disabled={actionDisabled}
                    onClick={() => downloadPdf(period.id, "mr")}
                  >
                    {t("reports.download_pdf_marathi")}
                  </button>
                </div>
              </div>

              <div className="rm-export-group">
                <h4>{t("reports.excel_format")}</h4>
                <div className="rm-export-buttons">
                  <button
                    type="button"
                    disabled={actionDisabled}
                    onClick={() => downloadExcel(period.id, "en")}
                  >
                    {t("reports.download_excel_english")}
                  </button>
                  <button
                    type="button"
                    disabled={actionDisabled}
                    onClick={() => downloadExcel(period.id, "mr")}
                  >
                    {t("reports.download_excel_marathi")}
                  </button>
                </div>
              </div>

              <button
                className="rm-share-btn"
                type="button"
                disabled={actionDisabled}
                onClick={() => shareReport(period.id)}
              >
                {t("reports.share_report")}
              </button>
            </section>
          );
        })}
      </div>
    </div>
  );
};

export default ReportsManagement;
