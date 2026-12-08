import React, { useState, useMemo, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next"; // ✅ ADDED
import "./Notifications.css";
import {
  fetchDashboard,
  getStoredUser,
  getUserId,
  markDashboardNotificationRead,
  toMediaUrl,
} from "../utils/dashboardApi";

// ⚠️ KEEP IN ENGLISH: Used for internal logic/status mapping
const typeBadgeMap = {
  "Registered": "navy",
  "Complaint Registered": "navy",
  "Verified": "amber",
  "Complaint Verified": "amber",
  "Assigned": "orange",
  "Staff Assigned": "orange",
  "Action Initiated": "orange",
  "Work Completed": "amber",
  "Complaint Status Updated": "orange",
  "Resolved/Closed": "green",
  "Complaint Resolved": "green",
};

const typeFilterMap = {
  Registered: ["Registered", "Complaint Registered"],
  Verified: ["Verified", "Complaint Verified"],
  Assigned: ["Assigned", "Staff Assigned"],
  "Action Initiated": ["Action Initiated"],
  "Work Completed": ["Work Completed"],
  "Status Updated": ["Complaint Status Updated"],
  "Resolved/Closed": ["Resolved/Closed", "Complaint Resolved"],
};

const notificationTypeTranslationKeys = {
  Registered: "citizenDashboard.lifecycle.registered",
  "Complaint Registered": "citizenDashboard.lifecycle.registered",
  Verified: "citizenDashboard.lifecycle.verified",
  "Complaint Verified": "citizenDashboard.lifecycle.verified",
  Assigned: "citizenDashboard.lifecycle.assigned",
  "Staff Assigned": "citizenDashboard.lifecycle.assigned",
  "Action Initiated": "citizenDashboard.lifecycle.action",
  "Work Completed": "citizenDashboard.lifecycle.completed",
  "Complaint Status Updated": "notifications.filter_status_updated",
  "Resolved/Closed": "citizenDashboard.lifecycle.closed",
  "Complaint Resolved": "citizenDashboard.resolved",
};

const isResolutionNotification = (notification) =>
  ["Complaint Resolved", "Resolved/Closed"].includes(notification.type) ||
  (notification.type === "Complaint Status Updated" &&
    /\b(resolved|closed)\b/i.test(notification.message || ""));

const getTableMessage = (notification, fallback) => {
  let message = String(notification.message || notification.title || "").trim();
  const complaintNumber = String(notification.complaintNumber || "").trim();

  if (complaintNumber) {
    const escapedComplaintNumber = complaintNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    message = message.replace(new RegExp(escapedComplaintNumber, "gi"), "");
  }

  message = message
    .replace(/^[\s:–—-]+|[\s:–—-]+$/g, "")
    .replace(/^(?:is|was|has been)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();

  return message
    ? `${message.charAt(0).toLocaleUpperCase()}${message.slice(1)}`
    : fallback;
};

const formatNotificationDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
};

const Notifications = ({ onBack }) => {
  const { t } = useTranslation(); // ✅ ADDED
  const translateNotificationType = (type) => {
    const key = notificationTypeTranslationKeys[type];
    return key ? t(key, { defaultValue: type }) : type;
  };

  const [searchTerm, setSearchTerm] = useState("");
  const [filterType, setFilterType] = useState("All");
  const [selectedNotification, setSelectedNotification] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [markingReadId, setMarkingReadId] = useState(null);
  const [readError, setReadError] = useState("");

  useEffect(() => {
    fetchDashboard("citizen", getUserId(getStoredUser()))
      .then(({ notifications: loaded = [] }) => setNotifications(loaded.map((notification) => ({
        ...notification,
        complaintNumber: notification.complaintNumber || "",
        title: notification.title || notification.type,
        date: formatNotificationDate(notification.createdAt || notification.time),
        details: notification.details || { category: "", issue: "", location: "" },
        photos: notification.photos || {},
      }))))
      .catch((error) => console.error("Failed to load citizen notifications:", error));
  }, []);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      const matchesSearch =
        (n.complaintNumber || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (n.title || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (n.message || "").toLowerCase().includes(searchTerm.toLowerCase());
      
      const matchesType = filterType === "All" || typeFilterMap[filterType]?.includes(n.type);
      return matchesSearch && matchesType;
    });
  }, [notifications, searchTerm, filterType]);

  const closeNotification = useCallback(async () => {
    if (!selectedNotification || markingReadId !== null) return;
    if (selectedNotification.isRead) {
      setSelectedNotification(null);
      return;
    }

    setReadError("");
    setMarkingReadId(selectedNotification.id);
    try {
      await markDashboardNotificationRead(selectedNotification.id);
      setNotifications((current) => current.map((notification) => (
        notification.id === selectedNotification.id
          ? { ...notification, isRead: true }
          : notification
      )));
      setSelectedNotification(null);
    } catch (error) {
      console.error("Failed to mark citizen notification as read:", error);
      setReadError(error?.message || t("notifications.markReadError"));
    } finally {
      setMarkingReadId(null);
    }
  }, [markingReadId, selectedNotification, t]);

  // Close modal on Escape key and prevent background scrolling.
  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void closeNotification();
      }
    };
    if (selectedNotification) {
      document.addEventListener("keydown", handleEscape);
      document.body.style.overflow = "hidden";
    }
    return () => {
      document.removeEventListener("keydown", handleEscape);
      document.body.style.overflow = "auto";
    };
  }, [closeNotification, selectedNotification]);

  const openNotification = (notification) => {
    setReadError("");
    setSelectedNotification(notification);
  };

  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget) {
      void closeNotification();
    }
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="cdp-notif-page">
      {/* Header */}
      <div className="cdp-notif-header">
        <button className="cdp-back-btn" onClick={onBack}>← {t('notifications.back_to_dashboard')}</button>
        <h1>{t('notifications.title')}</h1>
      </div>

      <div className="cdp-notif-content">
        <p className="cdp-notif-subtitle">
          {t('notifications.subtitle', { count: unreadCount })}
        </p>

        {/* Search and Filter Bar */}
        <div className="cdp-notif-controls">
          <div className="cdp-notif-search">
            <span className="cdp-notif-search-icon">🔍</span>
            <input
              type="text"
              placeholder={t('notifications.search_placeholder')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <div className="cdp-notif-filter">
            <label>{t('notifications.filter_label')}:</label>
            <select value={filterType} onChange={(e) => setFilterType(e.target.value)}>
              <option value="All">{t('notifications.filter_all')}</option>
              <option value="Registered">{t('notifications.filter_registered')}</option>
              <option value="Verified">{t('notifications.filter_verified')}</option>
              <option value="Assigned">{t('notifications.filter_assigned')}</option>
              <option value="Action Initiated">{t('notifications.filter_action_initiated')}</option>
              <option value="Work Completed">{t('notifications.filter_work_completed')}</option>
              <option value="Status Updated">{t('notifications.filter_status_updated')}</option>
              <option value="Resolved/Closed">{t('notifications.filter_resolved_closed')}</option>
            </select>
          </div>
        </div>

        {/* Notifications Table */}
        <div className="cdp-notif-table-container">
          {filteredNotifications.length === 0 ? (
            <div className="cdp-notif-empty-state">
              <div className="cdp-notif-empty-icon">🔔</div>
              <h4>{t('notifications.empty_title')}</h4>
              <p>{t('notifications.empty_desc')}</p>
            </div>
          ) : (
            <table className="cdp-notif-table">
              <thead>
                <tr>
                  <th>{t('notifications.col_status')}</th>
                  <th>{t('notifications.col_complaint_no')}</th>
                  <th>{t('notifications.col_message')}</th>
                  <th>{t('notifications.col_datetime')}</th>
                  <th>{t('notifications.col_action')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredNotifications.map((n) => (
                  <tr key={n.id} className={`cdp-notif-row ${!n.isRead ? "cdp-notif-unread" : ""}`}>
                    <td>
                      <span className={`cdp-notif-badge cdp-notif-badge-${typeBadgeMap[n.type]}`}>
                        {translateNotificationType(n.type)}
                      </span>
                    </td>
                    <td className="cdp-notif-mono">{n.complaintNumber}</td>
                    <td className="cdp-notif-message">
                      {!n.isRead && <span className="cdp-notif-unread-dot"></span>}
                      <span>{getTableMessage(n, t("notifications.noMessage"))}</span>
                    </td>
                    <td className="cdp-notif-mono">{n.date}</td>
                    <td>
                      <button 
                        className="cdp-notif-view-btn"
                        onClick={() => openNotification(n)}
                      >
                        {t('notifications.view_details')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ✅ OVERLAY MODAL for Complete Notification Details */}
      {selectedNotification && (
        <div className="cdp-notif-modal-overlay" onClick={handleBackdropClick}>
          <div className="cdp-notif-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="cdp-notif-modal-header">
              <div>
                <span className={`cdp-notif-modal-badge cdp-notif-badge-${typeBadgeMap[selectedNotification.type]}`}>
                  {translateNotificationType(selectedNotification.type)}
                </span>
                <h3>
                  {translateNotificationType(
                    selectedNotification.title || selectedNotification.type
                  )}
                </h3>
              </div>
              <button
                className="cdp-notif-modal-close"
                onClick={() => void closeNotification()}
                disabled={markingReadId !== null}
                aria-label={t("notifications.closeModal")}
              >
                ✕
              </button>
            </div>

            <div className="cdp-notif-modal-body">
              {readError && (
                <p className="cdp-notif-read-error" role="alert">
                  {readError}
                </p>
              )}
              {/* Full Message */}
              <div className="cdp-notif-modal-section">
                <h4>📢 {t('notifications.modal_message_title')}</h4>
                <p className="cdp-notif-modal-full-message">{selectedNotification.message}</p>
              </div>

              {/* Complaint Details Context */}
              <div className="cdp-notif-modal-section">
                <h4>ℹ️ {t('notifications.modal_related_details')}</h4>
                <div className="cdp-notif-context-grid">
                  <div className="cdp-notif-context-item">
                    <span>{t('notifications.modal_complaint_no')}</span>
                    <b className="cdp-notif-mono">{selectedNotification.complaintNumber}</b>
                  </div>
                  <div className="cdp-notif-context-item">
                    <span>{t('notifications.modal_category')}</span>
                    <b>
                      {selectedNotification.details.category
                        ? t(selectedNotification.details.category, {
                            defaultValue: selectedNotification.details.category,
                          })
                        : "—"}
                    </b>
                  </div>
                  <div className="cdp-notif-context-item">
                    <span>{t('notifications.modal_specific_issue')}</span>
                    <b>
                      {selectedNotification.details.issue
                        ? t(selectedNotification.details.issue, {
                            defaultValue: selectedNotification.details.issue,
                          })
                        : "—"}
                    </b>
                  </div>
                  <div className="cdp-notif-context-item">
                    <span>{t('notifications.modal_location')}</span>
                    <b>📍 {selectedNotification.details.location}</b>
                  </div>
                </div>
              </div>

              {/* Photographic Evidence */}
              {(selectedNotification.photos?.before ||
                (isResolutionNotification(selectedNotification) && selectedNotification.photos?.after)) && (
                <div className="cdp-notif-modal-section">
                  <h4>📷 {t('notifications.modal_photo_evidence')}</h4>
                  <div className="cdp-notif-photo-grid">
                    {selectedNotification.photos.before && (
                      <div className="cdp-notif-photo-card">
                        <span className="cdp-notif-photo-label">{t('notifications.photo_before')}</span>
                        <img className="cdp-notif-photo-image" src={toMediaUrl(selectedNotification.photos.before)} alt={t('notifications.photo_before')} />
                      </div>
                    )}
                    {isResolutionNotification(selectedNotification) && selectedNotification.photos?.after && (
                      <div className="cdp-notif-photo-card">
                        <span className="cdp-notif-photo-label">{t('notifications.photo_after')}</span>
                        <img className="cdp-notif-photo-image" src={toMediaUrl(selectedNotification.photos.after)} alt={t('notifications.photo_after')} />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Timestamp */}
              <div className="cdp-notif-modal-section">
                <h4>🕘 {t('notifications.modal_sent_title')}</h4>
                <p className="cdp-notif-timestamp">{selectedNotification.date}</p>
              </div>
            </div>

            <div className="cdp-notif-modal-footer">
              <button
                className="cdp-notif-modal-close-btn"
                onClick={() => void closeNotification()}
                disabled={markingReadId !== null}
              >
                {markingReadId !== null
                  ? t("notifications.markingRead")
                  : t("notifications.modal_close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Notifications;