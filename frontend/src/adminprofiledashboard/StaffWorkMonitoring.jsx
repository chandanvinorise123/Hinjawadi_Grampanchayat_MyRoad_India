import React, { useState, useMemo, useEffect } from "react";
import { useTranslation } from "react-i18next"; // ✅ ADDED
import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import "./StaffWorkMonitoring.css";
import { apiFetch } from "../utils/apiClient";
import { fetchDashboard, getStoredUser, getUserId, updateDashboardComplaint } from "../utils/dashboardApi";

const getComplaintHistoryEvents = (complaint, includeLegacyVerifierRemarks = false) => {
  const statusEvents = (Array.isArray(complaint.statusHistory) ? complaint.statusHistory : [])
    .map((entry, index) => ({
      id: `status-${entry._id || index}`,
      kind: "status",
      status: entry.status || "",
      actor: entry.actor || "Dashboard",
      details: entry.remarks || "",
      time: entry.updatedAt || complaint.updatedAt || "",
    }));
  const activityEvents = (Array.isArray(complaint.activityLog) ? complaint.activityLog : [])
    .filter((entry) => entry.message)
    .map((entry, index) => ({
      id: `activity-${entry._id || index}`,
      kind: "activity",
      status: "",
      actor: entry.actor || "Dashboard",
      details: entry.message,
      time: entry.createdAt || complaint.updatedAt || "",
    }));

  const events = [...statusEvents, ...activityEvents].sort((left, right) => {
    const leftTime = new Date(left.time || 0).getTime();
    const rightTime = new Date(right.time || 0).getTime();
    return (Number.isFinite(leftTime) ? leftTime : 0) -
      (Number.isFinite(rightTime) ? rightTime : 0);
  });

  if (!includeLegacyVerifierRemarks) return events;
  const verifierRemarks = complaint.verifierRemarks || complaint.previousRemarks;
  const verifierName = String(complaint.assignedVerifier || "").trim().toLowerCase();
  const hasVerifierEvent = events.some((event) => {
    const actor = String(event.actor || "").trim();
    const verifierActor = actor.match(/^verifier(?:\s*\((.*)\))?$/i);
    return event.details === verifierRemarks || Boolean(
      (verifierActor &&
        (!verifierActor[1] ||
          !verifierName ||
          verifierActor[1].trim().toLowerCase() === verifierName)) ||
        (verifierName && actor.toLowerCase() === verifierName)
    );
  });
  return verifierRemarks && !hasVerifierEvent ? [...events, {
    id: "legacy-verifier-activity",
    kind: "activity",
    status: "",
    actor: complaint.assignedVerifier || "Verifier",
    details: verifierRemarks,
    time: complaint.updatedAt || complaint.createdAt || "",
  }] : events;
};

const formatHistoryDate = (value, unavailableText, language) => {
  if (!value) return unavailableText;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString(language);
};

const createIndicHistoryPdf = async ({
  language,
  complaintNumber,
  summary,
  headers,
  rows,
  emptyText,
}) => {
  const doc = new jsPDF({ orientation: "landscape" });
  const margin = 6;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  const contentHeight = pageHeight - margin * 2;
  const rowsPerPage = headers.length === 6 ? 4 : 6;
  const pageRows = rows;
  const pageCount = Math.ceil(pageRows.length / rowsPerPage);
  const addText = (parent, tag, text, styles = {}) => {
    const element = document.createElement(tag);
    element.textContent = String(text ?? "");
    Object.assign(element.style, styles);
    parent.appendChild(element);
    return element;
  };

  for (let pageIndex = 0; pageIndex < Math.max(pageCount, 1); pageIndex += 1) {
    const reportId = `swm-indic-history-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`;
    const report = document.createElement("div");
    report.id = reportId;
    report.lang = language;
    Object.assign(report.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "1100px",
      padding: "20px",
      boxSizing: "border-box",
      visibility: "hidden",
      background: "#ffffff",
      color: "#23384d",
      fontFamily: '"Noto Sans Devanagari", "Nirmala UI", sans-serif',
      fontSize: "15px",
      lineHeight: "1.4",
    });

    const titleBar = document.createElement("header");
    Object.assign(titleBar.style, {
      margin: "-20px -20px 16px",
      padding: "18px 22px",
      background: "#0f2a48",
      color: "#ffffff",
    });
    addText(titleBar, "h1", summary.title, {
      margin: "0 0 6px",
      color: "#ffffff",
      fontSize: "22px",
      fontWeight: "700",
    });
    addText(titleBar, "p", `${summary.complaintLabel}: ${complaintNumber}`, {
      margin: "0",
      color: "#d7e8f4",
      fontSize: "14px",
    });
    report.appendChild(titleBar);

    const summaryGrid = document.createElement("div");
    Object.assign(summaryGrid.style, {
      display: "grid",
      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
      gap: "10px",
      marginBottom: "16px",
    });
    summary.items.forEach(({ label, value }) => {
      const card = document.createElement("div");
      Object.assign(card.style, {
        minWidth: "0",
        padding: "10px 12px",
        border: "1px solid #dce5ed",
        borderRadius: "6px",
        background: "#f6f9fc",
        overflowWrap: "anywhere",
      });
      addText(card, "p", label, {
        margin: "0 0 4px",
        color: "#607184",
        fontSize: "11px",
        fontWeight: "700",
      });
      addText(card, "strong", value, {
        color: "#173653",
        fontSize: "14px",
      });
      summaryGrid.appendChild(card);
    });
    report.appendChild(summaryGrid);

    const table = document.createElement("table");
    Object.assign(table.style, {
      width: "100%",
      borderCollapse: "collapse",
      tableLayout: "fixed",
      fontSize: "12px",
    });
    const columnGroup = document.createElement("colgroup");
    const columnWidths = headers.length === 6
      ? ["13%", "12%", "14%", "16%", "16%", "29%"]
      : ["20%", "16%", "15%", "18%", "31%"];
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
        padding: "8px",
        border: "1px solid #0e656d",
        background: "#136b70",
        color: "#ffffff",
        textAlign: "left",
        verticalAlign: "top",
        overflowWrap: "anywhere",
      });
      headerRow.appendChild(cell);
    });
    head.appendChild(headerRow);
    table.appendChild(head);

    const body = document.createElement("tbody");
    const rowsForPage = pageRows.slice(
      pageIndex * rowsPerPage,
      (pageIndex + 1) * rowsPerPage
    );
    if (!rowsForPage.length) {
      const cell = document.createElement("td");
      cell.colSpan = headers.length;
      cell.textContent = emptyText;
      Object.assign(cell.style, {
        padding: "12px 8px",
        border: "1px solid #cbd5e1",
        color: "#1e293b",
        textAlign: "center",
      });
      const emptyRow = document.createElement("tr");
      emptyRow.appendChild(cell);
      body.appendChild(emptyRow);
    }
    rowsForPage.forEach((row, rowIndex) => {
      const tableRow = document.createElement("tr");
      row.forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = String(value ?? "");
        Object.assign(cell.style, {
          padding: "7px 8px",
          border: "1px solid #cbd5e1",
          background: rowIndex % 2 === 0 ? "#f1f6fa" : "#ffffff",
          color: "#1e293b",
          verticalAlign: "top",
          overflowWrap: "anywhere",
          lineHeight: "1.35",
        });
        tableRow.appendChild(cell);
      });
      body.appendChild(tableRow);
    });
    table.appendChild(body);
    report.appendChild(table);
    document.body.appendChild(report);

    try {
      await document.fonts.ready;
      const canvas = await html2canvas(report, {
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
        canvas.toDataURL("image/png"),
        "PNG",
        margin,
        margin,
        canvas.width * imageScale,
        canvas.height * imageScale
      );
    } finally {
      report.remove();
    }
  }

  return doc;
};

const getComplaintCoordinates = (complaint) => {
  const coordinates = complaint.coordinates || {};
  const latitudeValue = [
    complaint.lat,
    coordinates.latitude,
    coordinates.lat,
  ].find((value) => value !== null && value !== undefined && value !== "");
  const longitudeValue = [
    complaint.lng,
    coordinates.longitude,
    coordinates.lng,
  ].find((value) => value !== null && value !== undefined && value !== "");
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);

  if (
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  ) {
    return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  }

  const location = typeof complaint.location === "string"
    ? complaint.location.trim()
    : complaint.location?.address || "";
  const coordinateMatch = location.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!coordinateMatch) return location;

  const fallbackLatitude = Number(coordinateMatch[1]);
  const fallbackLongitude = Number(coordinateMatch[2]);
  return Number.isFinite(fallbackLatitude) &&
    fallbackLatitude >= -90 &&
    fallbackLatitude <= 90 &&
    Number.isFinite(fallbackLongitude) &&
    fallbackLongitude >= -180 &&
    fallbackLongitude <= 180
    ? `${fallbackLatitude.toFixed(6)}, ${fallbackLongitude.toFixed(6)}`
    : location;
};

const getComplaintIssueLabel = (complaint, translate) => {
  const issue = complaint.issue || complaint.issueType || complaint.category || "";
  return issue ? translate(issue, { defaultValue: issue }) : "—";
};

const getHistoryTone = (status) => {
  const normalized = String(status || "").toLowerCase();
  if (["resolved", "closed", "verified", "completed"].some((value) => normalized.includes(value))) {
    return "success";
  }
  if (["rejected", "rework"].some((value) => normalized.includes(value))) return "danger";
  if (["assigned", "action", "progress", "inspection"].some((value) => normalized.includes(value))) {
    return "active";
  }
  return "neutral";
};

const verificationStatuses = ["Under Verification", "Under Review", "Submitted"];
const verifiedStatuses = ["Verified", "Closed"];
const returnedStatuses = ["Rejected", "Under Action"];
const monitoringStatusKeys = {
  new: "new",
  pending: "pending",
  assigned: "assigned",
  "under action": "under_action",
  "in progress": "in_progress",
  "under verification": "under_verification",
  "under review": "under_review",
  submitted: "submitted",
  verified: "verified",
  resolved: "resolved",
  closed: "closed",
  rejected: "rejected",
};

const getRoleText = (translate, isVerifier, key, options) => {
  const fallback = translate(`staff_work_monitoring.${key}`, options);
  return isVerifier
    ? translate(`staff_work_monitoring.verifier.${key}`, {
        ...options,
        defaultValue: fallback,
      })
    : fallback;
};

const getMonitoringStatusLabel = (status, roleText) => {
  const normalizedStatus = String(status || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  const statusKey = monitoringStatusKeys[normalizedStatus];
  return statusKey ? roleText(`status_${statusKey}`) : status;
};

const isHistoryEventForUser = (event, role, normalizedName, isAssignedToUser) => {
  const actor = String(event.actor || "").trim();
  const roleMatch = actor.match(/^(staff|verifier)(?:\s*\((.*)\))?$/i);
  if (roleMatch) {
    if (roleMatch[1].toLowerCase() !== role) return false;
    const actorName = String(roleMatch[2] || "").trim().toLowerCase();
    return actorName ? actorName === normalizedName : isAssignedToUser;
  }
  return Boolean(normalizedName) && actor.toLowerCase() === normalizedName;
};

export const StaffUserWorkHistory = ({ user, onClose }) => {
  const { t, i18n } = useTranslation();
  const isVerifier = String(user.role || "").toLowerCase() === "verifier";
  const assignedNameField = isVerifier ? "assignedVerifier" : "assignedStaff";
  const assignedIdField = isVerifier ? "assignedVerifierId" : "assignedStaffId";
  const userId = String(user.id || user._id || "").trim().toLowerCase();
  const userName = String(user.name || "").trim();
  const roleText = (key, options) => getRoleText(t, isVerifier, key, options);
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [pdfError, setPdfError] = useState("");
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  useEffect(() => {
    let active = true;
    fetchDashboard("admin", getUserId(getStoredUser()))
      .then((dashboard) => {
        if (active) setComplaints(dashboard.complaints || []);
      })
      .catch((error) => {
        if (!active) return;
        console.error("Failed to load user work history:", error);
        setLoadError(error.message || "");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);

  const { historyComplaints, historyEvents } = useMemo(() => {
    const normalizedName = userName.toLowerCase();
    const associated = complaints.flatMap((complaint) => {
      const assignedId = String(complaint[assignedIdField] || "")
        .trim()
        .toLowerCase();
      const assignedName = String(complaint[assignedNameField] || "")
        .trim()
        .toLowerCase();
      const isAssignedToUser =
        assignedId === userId || assignedName === normalizedName;
      const events = getComplaintHistoryEvents(complaint, isVerifier);
      const userEvents = events.filter((event) =>
        isHistoryEventForUser(
          event,
          isVerifier ? "verifier" : "staff",
          normalizedName,
          isAssignedToUser
        )
      );
      return isAssignedToUser || userEvents.length
        ? [{ complaint, events: userEvents }]
        : [];
    });
    const activities = associated
      .flatMap(({ complaint, events }) =>
        events.map((event) => ({
          ...event,
          complaint,
        }))
      )
      .sort((left, right) => {
        const leftTime = new Date(left.time || 0).getTime();
        const rightTime = new Date(right.time || 0).getTime();
        return (Number.isFinite(leftTime) ? leftTime : 0) -
          (Number.isFinite(rightTime) ? rightTime : 0);
      });
    return {
      historyComplaints: associated.map(({ complaint }) => complaint),
      historyEvents: activities,
    };
  }, [assignedIdField, assignedNameField, complaints, isVerifier, userId, userName]);

  const getStatusLabel = (status) => getMonitoringStatusLabel(status, roleText);

  const downloadUserWorkHistory = async () => {
    setPdfError("");
    setIsGeneratingPdf(true);
    try {
      const language = (i18n.resolvedLanguage || i18n.language || "en")
        .split(/[-_]/)[0]
        .toLowerCase();
      const dateLocale = language === "hi" || language === "mr"
        ? i18n.resolvedLanguage || i18n.language
        : undefined;
      const headers = [
        roleText("history_date"),
        roleText("col_id"),
        roleText("history_type"),
        roleText("history_status"),
        roleText("history_actor"),
        roleText("history_details"),
      ];
      const rows = historyEvents.map((entry) => {
        const complaintNumber = entry.complaint.complaintNumber ||
          entry.complaint.id ||
          entry.complaint._id ||
          "—";
        const issue = getComplaintIssueLabel(entry.complaint, t);
        return [
          formatHistoryDate(
            entry.time,
            roleText("history_not_recorded"),
            dateLocale
          ),
          complaintNumber,
          roleText(entry.kind === "status" ? "history_type_status" : "history_type_activity"),
          getStatusLabel(entry.status) || "—",
          entry.actor || "—",
          [issue, entry.details].filter(Boolean).join(" — "),
        ];
      });
      const filename = String(userName || userId || "user")
        .replace(/[^a-z0-9_-]+/gi, "-")
        .replace(/^-+|-+$/g, "") || "user";

      if (language === "hi" || language === "mr") {
        const doc = await createIndicHistoryPdf({
          language,
          complaintNumber: userName,
          summary: {
            title: t("staff_verifier_profile.history_pdf_title", {
              role: roleText("history_staff"),
            }),
            complaintLabel: roleText("history_staff"),
            items: [
              { label: roleText("history_staff"), value: userName },
              {
                label: t("staff_verifier_profile.history_complaint_count"),
                value: historyComplaints.length,
              },
              {
                label: t("staff_verifier_profile.history_activity_count"),
                value: historyEvents.length,
              },
            ],
          },
          headers,
          rows,
          emptyText: t("staff_verifier_profile.history_empty"),
        });
        doc.save(`${filename}-work-history.pdf`);
        return;
      }

      const doc = new jsPDF({ orientation: "landscape" });
      const pageWidth = doc.internal.pageSize.getWidth();
      doc.setFillColor(15, 42, 72);
      doc.rect(0, 0, pageWidth, 34, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text(
        t("staff_verifier_profile.history_pdf_title", {
          role: roleText("history_staff"),
        }),
        14,
        15
      );
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(`${roleText("history_staff")}: ${userName}`, 14, 24);
      doc.setTextColor(35, 54, 75);
      doc.setFontSize(9);
      doc.text(
        `${t("staff_verifier_profile.history_complaint_count")}: ${historyComplaints.length} · ${t("staff_verifier_profile.history_activity_count")}: ${historyEvents.length}`,
        14,
        41
      );
      autoTable(doc, {
        startY: 48,
        head: [headers],
        body: rows.length
          ? rows
          : [[t("staff_verifier_profile.history_empty"), "", "", "", "", ""]],
        theme: "grid",
        margin: { left: 14, right: 14, bottom: 14 },
        styles: {
          font: "helvetica",
          fontSize: 8,
          cellPadding: 3,
          overflow: "linebreak",
          textColor: [35, 54, 75],
        },
        headStyles: {
          fillColor: [19, 107, 112],
          textColor: 255,
          fontStyle: "bold",
        },
        alternateRowStyles: { fillColor: [242, 247, 250] },
      });
      doc.save(`${filename}-work-history.pdf`);
    } catch (error) {
      console.error("Failed to download user work history:", error);
      setPdfError(t("staff_verifier_profile.history_pdf_error"));
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <div
      className="swm-history-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="swm-history-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="svp-history-title"
      >
        <header className="swm-history-header">
          <div>
            <span className="swm-history-eyebrow">
              {t("staff_verifier_profile.history_eyebrow")}
            </span>
            <h2 id="svp-history-title">
              {t("staff_verifier_profile.history_title", {
                name: userName,
                role: roleText("history_staff"),
              })}
            </h2>
            <p>
              {t("staff_verifier_profile.history_subtitle", {
                role: roleText("history_staff"),
              })}
            </p>
          </div>
          <div className="swm-history-header-actions">
            <button
              type="button"
              className="swm-history-download"
              onClick={downloadUserWorkHistory}
              disabled={loading || isGeneratingPdf}
            >
              {t("staff_work_monitoring.history_download_pdf")}
            </button>
            <button
              type="button"
              className="swm-history-close"
              aria-label={t("staff_work_monitoring.history_close")}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>
        <div className="swm-history-body">
          {pdfError && <p className="swm-history-error" role="alert">{pdfError}</p>}
          {loading ? (
            <div className="swm-history-empty">
              <p>{t("staff_verifier_profile.history_loading")}</p>
            </div>
          ) : loadError ? (
            <p className="swm-history-error" role="alert">
              {t("staff_verifier_profile.history_load_error")} {loadError}
            </p>
          ) : (
            <>
              <div className="swm-history-summary">
                <div>
                  <span>{roleText("history_staff")}</span>
                  <strong>{userName || "—"}</strong>
                </div>
                <div>
                  <span>{t("staff_verifier_profile.history_complaint_count")}</span>
                  <strong>{historyComplaints.length}</strong>
                </div>
                <div>
                  <span>{t("staff_verifier_profile.history_activity_count")}</span>
                  <strong>{historyEvents.length}</strong>
                </div>
              </div>
              <div className="swm-history-timeline-heading">
                <h3>{roleText("history_timeline")}</h3>
                <span>{historyEvents.length}</span>
              </div>
              {historyEvents.length > 0 ? (
                <ol className="swm-history-timeline">
                  {[...historyEvents].reverse().map((entry) => {
                    const complaintNumber = entry.complaint.complaintNumber ||
                      entry.complaint.id ||
                      entry.complaint._id ||
                      "—";
                    return (
                      <li
                        className={`swm-history-event is-${entry.kind} is-${getHistoryTone(entry.status)}`}
                        key={`${complaintNumber}-${entry.id}`}
                      >
                        <span className="swm-history-event-marker" aria-hidden="true" />
                        <article>
                          <div className="swm-history-event-heading">
                            <div>
                              <span className={`swm-history-event-kind is-${entry.kind}`}>
                                {roleText(entry.kind === "status" ? "history_type_status" : "history_type_activity")}
                              </span>
                              {entry.status && (
                                <span className={`swm-history-event-status is-${getHistoryTone(entry.status)}`}>
                                  {getStatusLabel(entry.status)}
                                </span>
                              )}
                            </div>
                            <time>
                              {formatHistoryDate(
                                entry.time,
                                roleText("history_not_recorded"),
                                i18n.resolvedLanguage || i18n.language
                              )}
                            </time>
                          </div>
                          <p className="swm-history-event-actor">
                            {roleText("history_actor")}: <strong>{entry.actor || "—"}</strong>
                          </p>
                          <p className="swm-user-history-complaint">
                            <strong>{complaintNumber}</strong>
                            {" · "}
                            {getComplaintIssueLabel(entry.complaint, t)}
                          </p>
                          {entry.details && (
                            <p className="swm-history-event-details">{entry.details}</p>
                          )}
                        </article>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <div className="swm-history-empty">
                  <span aria-hidden="true">◷</span>
                  <p>{t("staff_verifier_profile.history_empty")}</p>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
};

const StaffWorkMonitoring = ({
  onBack,
  onOpenComplaintOnMap,
  monitoringRole = "staff",
}) => {
  const { t, i18n } = useTranslation();
  const isVerifierMonitoring = monitoringRole === "verifier";
  const assignedNameField = isVerifierMonitoring ? "assignedVerifier" : "assignedStaff";
  const assignedIdField = isVerifierMonitoring ? "assignedVerifierId" : "assignedStaffId";
  const roleText = (key, options) =>
    getRoleText(t, isVerifierMonitoring, key, options);

  const [staffList, setStaffList] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [selectedStaffId, setSelectedStaffId] = useState("");
  const [message, setMessage] = useState({ type: "", text: "" });
  const [historyComplaint, setHistoryComplaint] = useState(null);
  const [historyPdfError, setHistoryPdfError] = useState("");

  const historyEvents = useMemo(
    () => historyComplaint
      ? getComplaintHistoryEvents(historyComplaint, isVerifierMonitoring)
      : [],
    [historyComplaint, isVerifierMonitoring]
  );

  useEffect(() => {
    Promise.all([
      fetchDashboard("admin", getUserId(getStoredUser())),
      apiFetch(`/users?role=${isVerifierMonitoring ? "verifier" : "staff"}`)
        .then(async (response) => {
          const result = await response.json();
          if (!response.ok) {
            throw new Error(result.message || `Unable to load users (${response.status})`);
          }
          return result;
        }),
    ])
      .then(([dashboard, usersResult]) => {
        const users = (usersResult.users || []).map((user) => ({
          ...user,
          id: user._id || user.id,
          status: user.currentWorkStatus || "Active",
        }));
        setStaffList(users);
        setSelectedStaffId(users[0]?.id || "");
        setComplaints((dashboard.complaints || []).map((complaint) => ({
          ...complaint,
          assignedTo: complaint[assignedIdField] ||
            users.find((user) => user.name === complaint[assignedNameField])?.id || "",
        })));
      })
      .catch((error) => {
        const errorKey = isVerifierMonitoring
          ? "staff_work_monitoring.verifier.error_load_data"
          : "staff_work_monitoring.error_load_data";
        const errorText = t(errorKey);
        console.error(errorText, error);
        setMessage({
          type: "error",
          text: error.message ? `${errorText} ${error.message}` : errorText,
        });
      });
  }, [t, isVerifierMonitoring, assignedIdField, assignedNameField]);

  const showMessage = (type, text) => {
    setMessage({ type, text });
    setTimeout(() => setMessage({ type: "", text: "" }), 3000);
  };

  // Calculate Global Stats
  const stats = useMemo(() => isVerifierMonitoring ? ({
    totalStaff: staffList.length,
    activeTasks: complaints.filter((complaint) =>
      complaint.assignedTo && verificationStatuses.includes(complaint.status)
    ).length,
    pendingWork: complaints.filter((complaint) =>
      complaint.assignedTo && returnedStatuses.includes(complaint.status)
    ).length,
    completedWork: complaints.filter((complaint) =>
      complaint.assignedTo && verifiedStatuses.includes(complaint.status)
    ).length,
  }) : ({
    totalStaff: staffList.length,
    activeTasks: complaints.filter(c => c.status === "Under Action").length,
    pendingWork: complaints.filter(c => c.status === "Pending" || !c.assignedTo).length,
    completedWork: complaints.filter(c => c.status === "Resolved").length,
  }), [isVerifierMonitoring, staffList, complaints]);

  // Filter complaints for the selected staff member
  const selectedStaffComplaints = useMemo(() => 
    complaints.filter(c => c.assignedTo === selectedStaffId), 
  [complaints, selectedStaffId]);

  const selectedStaffDetails = staffList.find(s => s.id === selectedStaffId);
  const getStaffWorkCounts = (staff) => {
    if (!isVerifierMonitoring) {
      return {
        assigned: staff.assigned ?? 0,
        pending: staff.pending ?? 0,
        completed: staff.completed ?? 0,
      };
    }

    const assignedComplaints = complaints.filter((complaint) => complaint.assignedTo === staff.id);
    return {
      assigned: assignedComplaints.length,
      pending: assignedComplaints.filter((complaint) =>
        verificationStatuses.includes(complaint.status)
      ).length,
      completed: assignedComplaints.filter((complaint) =>
        verifiedStatuses.includes(complaint.status)
      ).length,
      returned: assignedComplaints.filter((complaint) =>
        returnedStatuses.includes(complaint.status)
      ).length,
    };
  };

  const openComplaintHistory = (complaint, staffName = "") => {
    setHistoryPdfError("");
    setHistoryComplaint({
      ...complaint,
      historyStaffName: staffName || complaint[assignedNameField] || "",
    });
  };

  const closeComplaintHistory = () => {
    setHistoryComplaint(null);
    setHistoryPdfError("");
  };

  useEffect(() => {
    if (!historyComplaint) return undefined;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") closeComplaintHistory();
    };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [historyComplaint]);

  const downloadComplaintHistory = async (complaint) => {
    setHistoryPdfError("");
    try {
      const issue = getComplaintIssueLabel(complaint, t);
      const staffName = complaint.historyStaffName || roleText("unassigned_staff");
      const complaintNumber = complaint.complaintNumber || complaint.id || "complaint";
      const filename = String(complaintNumber)
        .replace(/[^a-z0-9_-]+/gi, "-")
        .replace(/^-+|-+$/g, "");
      const headers = [
        t("staff_work_monitoring.history_date"),
        t("staff_work_monitoring.history_type"),
        t("staff_work_monitoring.history_status"),
        t("staff_work_monitoring.history_actor"),
        t("staff_work_monitoring.history_details"),
      ];
      const language = (i18n.resolvedLanguage || i18n.language || "en")
        .split(/[-_]/)[0]
        .toLowerCase();
      const historyRows = historyEvents.map((event) => [
        formatHistoryDate(
          event.time,
          t("staff_work_monitoring.history_not_recorded"),
          language === "hi" || language === "mr"
            ? i18n.resolvedLanguage || i18n.language
            : undefined
        ),
        t(event.kind === "status"
          ? "staff_work_monitoring.history_type_status"
          : "staff_work_monitoring.history_type_activity"),
        getStatusLabel(event.status) || "—",
        event.actor || "—",
        event.details || "—",
      ]);

      if (language === "hi" || language === "mr") {
        const doc = await createIndicHistoryPdf({
          language,
          complaintNumber,
          summary: {
            title: t("staff_work_monitoring.history_pdf_title"),
            complaintLabel: t("staff_work_monitoring.col_id"),
            items: [
              {
                label: t("staff_work_monitoring.history_issue"),
                value: issue,
              },
              { label: roleText("history_staff"), value: staffName },
              {
                label: t("staff_work_monitoring.history_current_status"),
                value: getStatusLabel(complaint.status) || "—",
              },
            ],
          },
          headers,
          rows: historyRows,
          emptyText: t("staff_work_monitoring.history_empty"),
        });
        doc.save(`${filename || "complaint"}-work-history.pdf`);
        return;
      }

      const doc = new jsPDF({ orientation: "landscape" });
      const pageWidth = doc.internal.pageSize.getWidth();

      doc.setFillColor(15, 42, 72);
      doc.rect(0, 0, pageWidth, 34, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text(t("staff_work_monitoring.history_pdf_title"), 14, 15);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(`${t("staff_work_monitoring.col_id")}: ${complaintNumber}`, 14, 24);
      doc.setTextColor(35, 54, 75);
      doc.setFontSize(9);
      doc.text(
        `${t("staff_work_monitoring.history_issue")}: ${issue}`,
        14,
        43,
        { maxWidth: pageWidth - 28 }
      );
      doc.text(
        `${roleText("history_staff")}: ${staffName}`,
        14,
        50,
        { maxWidth: pageWidth - 28 }
      );
      doc.text(
        `${t("staff_work_monitoring.history_current_status")}: ${getStatusLabel(complaint.status) || "—"}`,
        14,
        57,
        { maxWidth: pageWidth - 28 }
      );

      autoTable(doc, {
        startY: 64,
        head: [headers],
        body: historyEvents.length
          ? historyRows
          : [[t("staff_work_monitoring.history_empty"), "", "", "", ""]],
        theme: "grid",
        margin: { left: 14, right: 14, bottom: 14 },
        styles: {
          font: "helvetica",
          fontSize: 8,
          cellPadding: 3,
          overflow: "linebreak",
          textColor: [35, 54, 75],
        },
        headStyles: {
          fillColor: [19, 107, 112],
          textColor: 255,
          fontStyle: "bold",
        },
        alternateRowStyles: { fillColor: [242, 247, 250] },
        columnStyles: {
          0: { cellWidth: 42 },
          1: { cellWidth: 28 },
          2: { cellWidth: 34 },
          3: { cellWidth: 38 },
        },
      });

      doc.save(`${filename || "complaint"}-work-history.pdf`);
    } catch (error) {
      console.error("Failed to download complaint work history:", error);
      setHistoryPdfError(t("staff_work_monitoring.history_pdf_error"));
    }
  };

  // --- Actions ---
  const handleReassign = async (complaintId, newStaffId) => {
    const staff = staffList.find((item) => item.id === newStaffId);
    try {
      await updateDashboardComplaint(complaintId, {
        [assignedNameField]: staff?.name || newStaffId,
        [assignedIdField]: newStaffId,
      });
    } catch (error) {
      console.error(roleText("error_reassign"), error);
      showMessage("error", error.message || roleText("error_reassign"));
      return;
    }
    setComplaints(complaints.map(c => 
      c.id === complaintId
        ? {
            ...c,
            assignedTo: newStaffId,
            [assignedNameField]: staff?.name || newStaffId,
            [assignedIdField]: newStaffId,
          }
        : c
    ));
    showMessage("success", t('staff_work_monitoring.msg_reassigned_success'));
  };

  const getStatusLabel = (status) =>
    getMonitoringStatusLabel(status, roleText);

  const getPriorityLabel = (priority) => {
    const map = {
      "Critical": t('staff_work_monitoring.priority_critical'),
      "Urgent": t('staff_work_monitoring.priority_urgent'),
      "Normal": t('staff_work_monitoring.priority_normal'),
    };
    return map[priority] || priority;
  };

  const getStatusColor = (status) => {
    const colors = {
      "Pending": "amber",
      "Under Action": "navy",
      "Resolved": "green",
      "Under Verification": "navy",
      "Under Review": "navy",
      "Submitted": "navy",
      "Verified": "green",
      "Closed": "green",
      "Rejected": "amber",
    };
    return colors[status] || "navy";
  };

  const getPriorityColor = (priority) => {
    const colors = { "Critical": "red", "Urgent": "amber", "Normal": "green" };
    return colors[priority] || "navy";
  };

  return (
    <div className="swm-shell">
      {/* Header */}
      <div className="swm-header">
        <button className="swm-back-btn" onClick={onBack}>{t('staff_work_monitoring.back_to_dashboard')}</button>
        <div>
          <h2>{roleText('title')}</h2>
          <p>{roleText('subtitle')}</p>
        </div>
      </div>

      {message.text && <div className={`swm-message ${message.type}`}>{message.text}</div>}

      {/* Stats Row */}
      <div className="swm-stats-row">
        <div className="swm-stat-card"><h3>{roleText('stats.total_staff')}</h3><p>{stats.totalStaff}</p></div>
        <div className="swm-stat-card active"><h3>{roleText('stats.active_tasks')}</h3><p>{stats.activeTasks}</p></div>
        <div className="swm-stat-card pending"><h3>{roleText('stats.pending_work')}</h3><p>{stats.pendingWork}</p></div>
        <div className="swm-stat-card completed"><h3>{roleText('stats.completed_work')}</h3><p>{stats.completedWork}</p></div>
      </div>

      {/* Main Content Grid */}
      <div className="swm-main-grid">
        
        {/* LEFT PANEL: Available staff */}
        <div className="swm-panel swm-staff-list-panel">
          <h3 className="swm-panel-title">{roleText('available_staff')}</h3>
          {isVerifierMonitoring && staffList.length === 0 && (
            <p className="swm-empty">{roleText('no_verifiers_found')}</p>
          )}
          <div className="swm-staff-list">
            {staffList.map(staff => {
              const workCounts = getStaffWorkCounts(staff);
              return (
              <div 
                key={staff.id} 
                className={`swm-staff-item ${selectedStaffId === staff.id ? "active" : ""} ${staff.status === "On Leave" ? "on-leave" : ""}`}
                onClick={() => staff.status !== "On Leave" && setSelectedStaffId(staff.id)}
              >
                <div className="swm-staff-info">
                  <div className="swm-avatar">{staff.name.charAt(0)}</div>
                  <div>
                    <strong>{staff.name}</strong>
                    <small>{staff.contact}</small>
                  </div>
                </div>
                <div className="swm-staff-stats">
                  <span className="swm-stat-badge assigned" title={t('staff_work_monitoring.assigned')}>{workCounts.assigned}</span>
                  <span className="swm-stat-badge pending" title={roleText('pending')}>{workCounts.pending}</span>
                  <span className="swm-stat-badge completed" title={roleText('completed')}>{workCounts.completed}</span>
                  {isVerifierMonitoring && (
                    <span className="swm-stat-badge returned" title={roleText('returned')}>{workCounts.returned}</span>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT PANEL: Selected staff workload */}
        <div className="swm-panel swm-work-details-panel">
          
          <div className="swm-section">
            <div className="swm-section-header">
              <h3>{roleText('workload_for', { name: selectedStaffDetails?.name })}</h3>
              <span className="swm-count-badge">{selectedStaffComplaints.length} {t('staff_work_monitoring.complaints')}</span>
            </div>
            
            {selectedStaffComplaints.length === 0 ? (
              <p className="swm-empty">{roleText('no_complaints_assigned')}</p>
            ) : (
              <div className="swm-table-wrap">
                <table className="swm-table">
                  <thead>
                    <tr>
                      <th>{t('staff_work_monitoring.col_id')}</th>
                      <th>{t('staff_work_monitoring.col_issue')}</th>
                      <th>{t('staff_work_monitoring.col_area')}</th>
                      <th>{t('staff_work_monitoring.col_priority')}</th>
                      <th>{t('staff_work_monitoring.col_status')}</th>
                      <th>{t('staff_work_monitoring.col_action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedStaffComplaints.map(c => (
                      <tr key={c.id || c._id}>
                        <td className="swm-mono" title={c.complaintNumber || c.id || c._id}>
                          {onOpenComplaintOnMap ? (
                            <button
                              className="swm-map-cell-link"
                              type="button"
                              aria-label={t("staff_work_monitoring.view_on_map_aria", {
                                number: c.complaintNumber || c.id || c._id,
                              })}
                              onClick={() => onOpenComplaintOnMap(c)}
                            >
                              {c.complaintNumber || c.id || c._id}
                            </button>
                          ) : (
                            c.complaintNumber || c.id || c._id
                          )}
                        </td>
                        <td className="swm-issue-cell" title={getComplaintIssueLabel(c, t)}>
                          {getComplaintIssueLabel(c, t)}
                        </td>
                        <td className="swm-area-cell" title={getComplaintCoordinates(c) || "—"}>
                          {onOpenComplaintOnMap && getComplaintCoordinates(c) ? (
                            <button
                              className="swm-map-cell-link"
                              type="button"
                              aria-label={t("staff_work_monitoring.view_on_map_aria", {
                                number: c.complaintNumber || c.id || c._id,
                              })}
                              onClick={() => onOpenComplaintOnMap(c)}
                            >
                              {getComplaintCoordinates(c)}
                            </button>
                          ) : (
                            getComplaintCoordinates(c) || "—"
                          )}
                        </td>
                        <td><span className={`swm-badge swm-priority-${getPriorityColor(c.priority)}`}>{getPriorityLabel(c.priority)}</span></td>
                        <td><span className={`swm-badge swm-status-${getStatusColor(c.status)}`}>{getStatusLabel(c.status)}</span></td>
                        <td>
                          <div className="swm-row-actions">
                            <select
                              className="swm-select-sm"
                              defaultValue=""
                              onChange={(e) => e.target.value && handleReassign(c.id, e.target.value)}
                            >
                              <option value="" disabled>{roleText('reassign_to')}</option>
                              {staffList.filter(s => s.id !== c.assignedTo && s.status !== "On Leave").map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                            </select>
                            <button
                              className="swm-history-btn"
                              type="button"
                              aria-label={t("staff_work_monitoring.history_button_aria", {
                                number: c.complaintNumber || c.id,
                              })}
                              onClick={() => openComplaintHistory(
                                c,
                                staffList.find((staff) => staff.id === c.assignedTo)?.name ||
                                  c[assignedNameField] ||
                                  selectedStaffDetails?.name
                              )}
                            >
                              {t("staff_work_monitoring.history_button")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

        </div>
      </div>
      {historyComplaint && (
        <div
          className="swm-history-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeComplaintHistory();
          }}
        >
          <section
            className="swm-history-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="swm-history-title"
          >
            <header className="swm-history-header">
              <div>
                <span className="swm-history-eyebrow">
                  {t("staff_work_monitoring.history_eyebrow")}
                </span>
                <h2 id="swm-history-title">
                  {historyComplaint.complaintNumber || t("staff_work_monitoring.history_title")}
                </h2>
                <p>{t("staff_work_monitoring.history_subtitle")}</p>
              </div>
              <div className="swm-history-header-actions">
                <button
                  type="button"
                  className="swm-history-download"
                  onClick={() => downloadComplaintHistory(historyComplaint)}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24">
                    <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 18v3h14v-3" />
                  </svg>
                  {t("staff_work_monitoring.history_download_pdf")}
                </button>
                <button
                  type="button"
                  className="swm-history-close"
                  aria-label={t("staff_work_monitoring.history_close")}
                  onClick={closeComplaintHistory}
                >
                  ×
                </button>
              </div>
            </header>

            <div className="swm-history-body">
              <div className="swm-history-summary">
                <div>
                  <span>{t("staff_work_monitoring.history_issue")}</span>
                  <strong>{getComplaintIssueLabel(historyComplaint, t)}</strong>
                </div>
                <div>
                  <span>{roleText("history_staff")}</span>
                  <strong>{historyComplaint.historyStaffName || roleText("unassigned_staff")}</strong>
                </div>
                <div>
                  <span>{t("staff_work_monitoring.history_current_status")}</span>
                  <strong className={`swm-history-current-status is-${getHistoryTone(historyComplaint.status)}`}>
                    {getStatusLabel(historyComplaint.status) || "—"}
                  </strong>
                </div>
                {historyComplaint.location && (
                  <div className="swm-history-summary-location">
                    <span>{t("staff_work_monitoring.history_location")}</span>
                    <strong>
                      {typeof historyComplaint.location === "string"
                        ? historyComplaint.location
                        : historyComplaint.location.address || "—"}
                    </strong>
                  </div>
                )}
              </div>

              {historyPdfError && (
                <p className="swm-history-error" role="alert">{historyPdfError}</p>
              )}

              <div className="swm-history-timeline-heading">
                <h3>{t("staff_work_monitoring.history_timeline")}</h3>
                <span>{historyEvents.length}</span>
              </div>
              {historyEvents.length > 0 ? (
                <ol className="swm-history-timeline">
                  {[...historyEvents].reverse().map((event) => (
                    <li
                      className={`swm-history-event is-${event.kind} is-${getHistoryTone(event.status)}`}
                      key={event.id}
                    >
                      <span className="swm-history-event-marker" aria-hidden="true" />
                      <article>
                        <div className="swm-history-event-heading">
                          <div>
                            <span className={`swm-history-event-kind is-${event.kind}`}>
                              {t(event.kind === "status"
                                ? "staff_work_monitoring.history_type_status"
                                : "staff_work_monitoring.history_type_activity")}
                            </span>
                            {event.status && (
                              <span className={`swm-history-event-status is-${getHistoryTone(event.status)}`}>
                                {getStatusLabel(event.status)}
                              </span>
                            )}
                          </div>
                          <time>{formatHistoryDate(
                            event.time,
                            t("staff_work_monitoring.history_not_recorded")
                          )}</time>
                        </div>
                        <p className="swm-history-event-actor">
                          {t("staff_work_monitoring.history_actor")}: <strong>{event.actor}</strong>
                        </p>
                        {event.details && <p className="swm-history-event-details">{event.details}</p>}
                      </article>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="swm-history-empty">
                  <span aria-hidden="true">◷</span>
                  <p>{t("staff_work_monitoring.history_empty")}</p>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default StaffWorkMonitoring;