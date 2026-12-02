import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { DomEvent, divIcon, geoJSON } from "leaflet";
import { GeoJSON, MapContainer, Marker, TileLayer, useMap } from "react-leaflet";
import "./staffdashboard.css";
import logo from "../assets/logo.jpeg";
import { fetchDashboard, fetchStaffAssignedComplaints, fetchStaffNewComplaints, getStoredUser, getUserId, updateDashboardComplaint, updateDashboardProfile, markDashboardNotificationRead, toMediaUrl, uploadDashboardPhoto } from "../utils/dashboardApi";

// ✅ Import all full-page components
import MyProfile from "../staffprofiledashboard/MyProfile";
import AssignedComplaints from "../staffprofiledashboard/AssignedComplaints";
import ComplaintDetails from "../staffprofiledashboard/ComplaintDetails";
import PhysicalInspection from "../staffprofiledashboard/PhysicalInspection";
import ActionWorkManagement from "../staffprofiledashboard/ActionWorkManagement";
import ComplaintStatus from "../staffprofiledashboard/ComplaintStatus";
import ComplaintHistory from "../staffprofiledashboard/ComplaintHistory";
import Notifications from "../staffprofiledashboard/Notifications";
import LocationMap from "../staffprofiledashboard/LocationMap";
import StaffComplaintDetails from "../staffprofiledashboard/StaffComplaintDetails";
import CompletedWork from "../verifierprofiledashboard/CompletedWork";
import AdminComplaintsMap from "../components/maps/AdminComplaintsMap";
import { isApprovedCompletedWork } from "../utils/completedWork";
import {
  getComplaintMapMarkerSvg,
  getComplaintMapPinType,
  isComplaintAwaitingVerification,
  isComplaintReworkRequested,
} from "../components/maps/complaintMapMarker";
import { isWithinReportedRange } from "../components/maps/homeComplaintMapFilters";
import getHomeMapClientId from "../utils/homeMapClientId";

/* ============================================
   CONSTANTS & CONFIGURATION
   ============================================ */

const stageTone = ["amber", "orange", "orange", "orange", "amber", "green"];
const mapColors = ["#e07b1c", "#2e6cb0", "#1d8a5c", "#c1900a", "#cf4438", "#7a5c9e"];
const STAFF_DASHBOARD_VIEW_KEY = "staffDashboardActiveView";

const colorForCategory = (category) => {
  let hash = 0;
  for (let i = 0; i < category.length; i++) {
    hash = category.charCodeAt(i) + ((hash << 5) - hash);
  }
  return mapColors[Math.abs(hash) % mapColors.length];
};

const priorityTone = { Critical: "red", Urgent: "amber", Normal: "green", High: "red", Medium: "amber", Low: "green" };
const getStaffDisplayStatus = (status) =>
  String(status || "").trim().toLowerCase() === "under action"
    ? "Assigned"
    : status;
// Sidebar keys that live inside the "All Complaints" dropdown
const complaintNavKeys = [
  "new",
  "my",
  "action",
  "updated",
  "history",
];

const stageForComplaintStatus = (status) => {
  const normalized = String(status || "").toLowerCase();
  if (["under verification", "under review", "verified"].includes(normalized)) return 4;
  if (["resolved", "closed"].includes(normalized)) return 5;
  if (normalized === "assigned") return 1;
  if (normalized === "under action") return 2;
  if (normalized === "in progress") return 3;
  if (normalized === "rejected") return 2;
  return 0;
};

const mapStaffComplaint = (complaint) => ({
  ...complaint,
  stage: stageForComplaintStatus(complaint.status),
  verifierRemarks: [...(complaint.statusHistory || [])]
    .reverse()
    .find((entry) => entry.status === "Rejected")?.remarks || complaint.verifierRemarks || "",
  inspection: complaint.inspection || {
    remarks: "",
    sitePhoto: complaint.images?.[0] || "",
    actionTaken: "",
    completionPhoto: "",
    completionPhotos: [],
    inspectionDate: "",
    completionDate: "",
  },
});

const StaffWorkPhotoMapBounds = ({ boundaryGeoJson, position }) => {
  const map = useMap();
  const [latitude, longitude] = position;

  useEffect(() => {
    const fitMap = () => {
      map.invalidateSize();
      if (boundaryGeoJson) {
        const bounds = geoJSON(boundaryGeoJson).getBounds();
        if (bounds.isValid()) {
          if (!bounds.contains(position)) bounds.extend(position);
          map.fitBounds(bounds, { padding: [16, 16] });
          return;
        }
      }
      map.setView(position, 15, { animate: false });
    };
    let fullscreenTimeout;
    const handleFullscreenChange = () => {
      window.clearTimeout(fullscreenTimeout);
      fullscreenTimeout = window.setTimeout(fitMap, 300);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    fitMap();
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.clearTimeout(fullscreenTimeout);
    };
  }, [boundaryGeoJson, latitude, longitude, map, position]);

  return null;
};

const StaffWorkPhotoMapControls = ({
  mapTypeId,
  onMapTypeChange,
  translate,
}) => {
  const map = useMap();
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    let resizeTimeout;
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === map.getContainer());
      window.clearTimeout(resizeTimeout);
      resizeTimeout = window.setTimeout(() => map.invalidateSize(), 200);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.clearTimeout(resizeTimeout);
    };
  }, [map]);

  useEffect(() => {
    const controls = map.getContainer().querySelectorAll(
      ".sd-map-work-map-controls .leaflet-control"
    );
    controls.forEach((control) => {
      DomEvent.disableClickPropagation(control);
      DomEvent.disableScrollPropagation(control);
    });

    return () => {
      controls.forEach((control) => DomEvent.off(control));
    };
  }, [map]);

  const toggleFullscreen = async (event) => {
    event.stopPropagation();
    try {
      if (document.fullscreenElement === map.getContainer()) {
        await document.exitFullscreen();
      } else {
        await map.getContainer().requestFullscreen();
      }
    } catch (error) {
      console.error("Unable to toggle staff work photo map fullscreen:", error);
    }
  };

  const isSatellite = mapTypeId === "satellite";

  return (
    <>
      <div className="leaflet-top leaflet-left sd-map-work-map-controls">
        <div className="leaflet-control">
          <button
            type="button"
            className="sd-map-work-map-control-button sd-map-work-map-type-button"
            aria-label={translate(isSatellite ? "home.mapRoadmapView" : "home.mapSatelliteView")}
            aria-pressed={isSatellite}
            onClick={(event) => {
              event.stopPropagation();
              onMapTypeChange(isSatellite ? "roadmap" : "satellite");
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M14.5 3.5 20.5 9.5l-3.2 3.2-6-6 3.2-3.2ZM10 8l6 6M8 11 4 15m5-1-5 5m9-7 6 6" />
            </svg>
            <span>{translate(isSatellite ? "home.mapRoadmapView" : "home.mapSatelliteView")}</span>
          </button>
        </div>
      </div>
      <div className="leaflet-top leaflet-right sd-map-work-map-controls">
        <div className="leaflet-control">
          <button
            type="button"
            className="sd-map-work-map-control-button sd-map-work-map-fullscreen-button"
            aria-label={translate(isFullscreen
              ? "staff_dashboard.map_exit_fullscreen"
              : "staff_dashboard.map_open_fullscreen")}
            aria-pressed={isFullscreen}
            title={translate(isFullscreen
              ? "staff_dashboard.map_exit_fullscreen"
              : "staff_dashboard.map_open_fullscreen")}
            onClick={toggleFullscreen}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              {isFullscreen ? (
                <path d="M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4" />
              ) : (
                <path d="M9 3H3v6m12-6h6v6m0 6v6h-6M9 21H3v-6" />
              )}
            </svg>
          </button>
        </div>
      </div>
    </>
  );
};

const STAFF_MAP_MAX_WORK_PHOTOS = 2;
const STAFF_MAP_MAX_PHOTO_SIZE = 10 * 1024 * 1024;
const STAFF_MAP_ALLOWED_PHOTO_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const StaffMapWorkUpload = ({
  complaint,
  onSubmitWork,
  translate,
  staffName,
  boundaryGeoJson,
}) => {
  const [photos, setPhotos] = useState([]);
  const photosRef = useRef([]);
  const formOverlayRef = useRef(null);
  const uploadTriggerRef = useRef(null);
  const [formPortalContainer, setFormPortalContainer] = useState(() =>
    typeof document === "undefined"
      ? null
      : document.fullscreenElement || document.body
  );
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [mapTypeId, setMapTypeId] = useState("roadmap");
  const filePickerActiveRef = useRef(false);
  const filePickerFocusTimeoutRef = useRef(null);
  const filePickerPortalContainerRef = useRef(null);
  const filePickerFullscreenElementRef = useRef(null);
  const fullscreenFallbackElementRef = useRef(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const cameraOpenRef = useRef(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [cameraError, setCameraError] = useState("");
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const cameraStreamRef = useRef(null);

  const clearFullscreenFallback = useCallback(() => {
    fullscreenFallbackElementRef.current?.classList.remove(
      "sd-work-photo-picker-fullscreen-fallback"
    );
    fullscreenFallbackElementRef.current = null;
  }, []);

  const resolveFormPortalContainer = useCallback((trigger = uploadTriggerRef.current) => {
    if (typeof document === "undefined") return null;
    const fullscreenElement = document.fullscreenElement;
    if (fullscreenElement && formOverlayRef.current?.contains(fullscreenElement)) {
      return formPortalContainer;
    }
    const complaintOverlay = trigger?.closest(".map-dashboard-complaint-overlay");
    if (
      complaintOverlay &&
      (complaintOverlay.classList.contains("is-fullscreen") ||
        (fullscreenElement && fullscreenElement.contains(complaintOverlay)))
    ) {
      return complaintOverlay;
    }
    return fullscreenElement || document.body;
  }, [formPortalContainer]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const pickerFullscreenElement = filePickerFullscreenElementRef.current;
      if (
        filePickerActiveRef.current &&
        pickerFullscreenElement?.isConnected &&
        !document.fullscreenElement
      ) {
        pickerFullscreenElement.classList.add(
          "sd-work-photo-picker-fullscreen-fallback"
        );
        fullscreenFallbackElementRef.current = pickerFullscreenElement;
        return;
      }

      if (document.fullscreenElement) {
        clearFullscreenFallback();
      }
      if (!filePickerActiveRef.current) {
        setFormPortalContainer(resolveFormPortalContainer());
      }
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, [clearFullscreenFallback, resolveFormPortalContainer]);

  const status = String(complaint.status || "").trim().toLowerCase();
  const latitudeValue = complaint.lat ?? complaint.coordinates?.latitude;
  const longitudeValue = complaint.lng ?? complaint.coordinates?.longitude;
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  const hasCoordinates =
    latitudeValue !== null &&
    latitudeValue !== undefined &&
    latitudeValue !== "" &&
    longitudeValue !== null &&
    longitudeValue !== undefined &&
    longitudeValue !== "" &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180;
  const mapPosition = useMemo(
    () => [latitude, longitude],
    [latitude, longitude]
  );
  const googleMapsLocationUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
  const openGoogleMapsLocation = useCallback(() => {
    window.open(googleMapsLocationUrl, "_blank", "noopener,noreferrer");
  }, [googleMapsLocationUrl]);
  const workPhotoMarkerEvents = useMemo(
    () => ({ click: openGoogleMapsLocation }),
    [openGoogleMapsLocation]
  );
  const markerCategory = complaint.category;
  const markerIssue = complaint.issue;
  const markerIssueType = complaint.issueType;
  const workPhotoMarkerIcon = useMemo(() => divIcon({
    className: "scm-marker",
    html: getComplaintMapMarkerSvg({
      category: markerCategory,
      issue: markerIssue,
      issueType: markerIssueType,
    }, "assigned", true, 0.75),
    iconSize: [39, 50],
    iconAnchor: [19.5, 47],
  }), [markerCategory, markerIssue, markerIssueType]);
  const locationValue = typeof complaint.location === "string"
    ? complaint.location
    : complaint.location?.address || complaint.location?.name || "";
  const displayedStaffName = String(staffName || complaint.assignedStaff || "").trim() ||
    translate("staff_dashboard.map_staff_name_unavailable");

  const stopRearCamera = useCallback(() => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    cameraOpenRef.current = false;
    setCameraError("");
    setIsCameraOpen(false);
  }, []);

  const clearPhotos = useCallback(() => {
    photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.preview));
    photosRef.current = [];
    setPhotos([]);
  }, []);

  const closeForm = useCallback((force = false) => {
    if (isSaving && !force) return;
    stopRearCamera();
    clearPhotos();
    setError("");
    setCameraError("");
    filePickerActiveRef.current = false;
    window.clearTimeout(filePickerFocusTimeoutRef.current);
    filePickerFocusTimeoutRef.current = null;
    filePickerPortalContainerRef.current = null;
    filePickerFullscreenElementRef.current = null;
    clearFullscreenFallback();
    setIsFormOpen(false);
  }, [clearFullscreenFallback, clearPhotos, isSaving, stopRearCamera]);

  const restoreFilePickerView = useCallback(() => {
    const portalContainer = filePickerPortalContainerRef.current;
    const fullscreenElement = filePickerFullscreenElementRef.current;
    filePickerPortalContainerRef.current = null;
    filePickerFullscreenElementRef.current = null;
    filePickerActiveRef.current = false;

    setFormPortalContainer(
      portalContainer?.isConnected
        ? portalContainer
        : resolveFormPortalContainer()
    );

    if (
      !document.fullscreenElement &&
      fullscreenElement?.isConnected &&
      typeof fullscreenElement.requestFullscreen === "function"
    ) {
      fullscreenElement.requestFullscreen().catch((fullscreenError) => {
        console.error(
          "Unable to restore the map's fullscreen view after choosing work photos:",
          fullscreenError
        );
      });
    }
  }, [resolveFormPortalContainer]);

  useEffect(() => {
    if (!isFormOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isFormOpen]);

  useEffect(() => {
    if (!isFormOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      if (cameraOpenRef.current) {
        stopRearCamera();
      } else {
        closeForm();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isFormOpen, closeForm, stopRearCamera]);

  useEffect(() => {
    if (!isFormOpen) return undefined;
    const handleWindowFocus = () => {
      if (!filePickerActiveRef.current) return;
      window.clearTimeout(filePickerFocusTimeoutRef.current);
      filePickerFocusTimeoutRef.current = window.setTimeout(() => {
        if (!filePickerActiveRef.current) return;
        restoreFilePickerView();
      }, 500);
    };

    window.addEventListener("focus", handleWindowFocus);
    return () => {
      window.removeEventListener("focus", handleWindowFocus);
      window.clearTimeout(filePickerFocusTimeoutRef.current);
      filePickerFocusTimeoutRef.current = null;
    };
  }, [isFormOpen, restoreFilePickerView]);

  useEffect(() => {
    if (!isCameraOpen || !videoRef.current || !cameraStreamRef.current) return;
    videoRef.current.srcObject = cameraStreamRef.current;
    videoRef.current.play().catch((playError) => {
      console.error("Staff map rear camera preview failed:", playError);
      setCameraError(translate("staff_dashboard.map_camera_preview_error"));
    });
  }, [isCameraOpen, translate]);

  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.preview));
    clearFullscreenFallback();
  }, [clearFullscreenFallback]);

  const addPhoto = (file) => {
    if (!file) return false;
    if (photosRef.current.length >= STAFF_MAP_MAX_WORK_PHOTOS) {
      setError(translate("staff_dashboard.map_photo_limit_error"));
      return false;
    }

    const fileType = String(file.type || "").toLowerCase();
    if (!STAFF_MAP_ALLOWED_PHOTO_TYPES.has(fileType)) {
      setError(translate("staff_dashboard.map_photo_type_error"));
      return false;
    }
    if (file.size <= 0) {
      setError(translate("staff_dashboard.map_photo_type_error"));
      return false;
    }
    if (file.size > STAFF_MAP_MAX_PHOTO_SIZE) {
      setError(translate("staff_dashboard.map_photo_size_error"));
      return false;
    }

    const nextPhotos = [
      ...photosRef.current,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        preview: URL.createObjectURL(file),
        publicUrl: "",
      },
    ];
    photosRef.current = nextPhotos;
    setPhotos(nextPhotos);
    setError("");
    setCameraError("");
    return true;
  };

  const handleFileSelection = (event) => {
    const selectedFiles = Array.from(event.target.files || []);
    const availableSlots = STAFF_MAP_MAX_WORK_PHOTOS - photosRef.current.length;
    for (const file of selectedFiles.slice(0, availableSlots)) {
      addPhoto(file);
    }
    if (selectedFiles.length > availableSlots) {
      setError(translate("staff_dashboard.map_photo_limit_error"));
    }
    window.clearTimeout(filePickerFocusTimeoutRef.current);
    filePickerFocusTimeoutRef.current = null;
    event.target.value = "";
    restoreFilePickerView();
  };

  const openFilePicker = () => {
    if (!fileInputRef.current) return;
    window.clearTimeout(filePickerFocusTimeoutRef.current);
    filePickerFocusTimeoutRef.current = null;
    filePickerPortalContainerRef.current = formPortalContainer;
    filePickerFullscreenElementRef.current = document.fullscreenElement;
    filePickerActiveRef.current = true;
    fileInputRef.current.click();
  };

  const removePhoto = (photoId) => {
    const removedPhoto = photosRef.current.find((photo) => photo.id === photoId);
    if (removedPhoto) URL.revokeObjectURL(removedPhoto.preview);
    const nextPhotos = photosRef.current.filter((photo) => photo.id !== photoId);
    photosRef.current = nextPhotos;
    setPhotos(nextPhotos);
    setError("");
  };

  const openRearCamera = async () => {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(translate("staff_dashboard.map_camera_unavailable"));
      return;
    }

    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: "environment" } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
      }
      const facingMode = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
      if (facingMode && facingMode !== "environment") {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error("The active camera is not the rear camera.");
      }
      cameraStreamRef.current = stream;
      cameraOpenRef.current = true;
      setIsCameraOpen(true);
    } catch (cameraAccessError) {
      console.error("Staff map rear camera access failed:", cameraAccessError);
      setCameraError(translate("staff_dashboard.map_camera_access_error"));
    }
  };

  const captureRearPhoto = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!video?.videoWidth || !video.videoHeight || !canvas || !context) {
      setCameraError(translate("staff_dashboard.map_camera_not_ready"));
      return;
    }

    setIsCapturing(true);
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    try {
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.92)
      );
      if (!blob) {
        setCameraError(translate("staff_dashboard.map_camera_capture_error"));
        return;
      }
      const file = new File([blob], `work-photo-${Date.now()}.jpg`, {
        type: "image/jpeg",
      });
      if (addPhoto(file) && photosRef.current.length >= STAFF_MAP_MAX_WORK_PHOTOS) {
        stopRearCamera();
      }
    } catch (captureError) {
      console.error("Staff map work photo capture failed:", captureError);
      setCameraError(translate("staff_dashboard.map_camera_capture_error"));
    } finally {
      setIsCapturing(false);
    }
  };

  const submitWorkPhotos = async (event) => {
    event.preventDefault();
    if (photosRef.current.length === 0) {
      setError(translate("staff_dashboard.map_after_photo_required"));
      return;
    }

    const complaintId = complaint.id || complaint._id;
    if (!complaintId) {
      setError(translate("staff_dashboard.map_complaint_not_found"));
      return;
    }

    setIsSaving(true);
    setError("");
    try {
      const photoUrls = [];
      for (const photo of photosRef.current) {
        let publicUrl = photo.publicUrl;
        if (!publicUrl) {
          const uploaded = await uploadDashboardPhoto(photo.file);
          if (typeof uploaded.publicUrl !== "string" || !uploaded.publicUrl.trim()) {
            throw new Error(translate("staff_dashboard.map_upload_error"));
          }
          publicUrl = uploaded.publicUrl;
          const nextPhotos = photosRef.current.map((currentPhoto) =>
            currentPhoto.id === photo.id
              ? { ...currentPhoto, publicUrl }
              : currentPhoto
          );
          photosRef.current = nextPhotos;
          setPhotos(nextPhotos);
        }
        photoUrls.push(publicUrl);
      }
      await onSubmitWork(complaintId, photoUrls);
      closeForm(true);
    } catch (submitError) {
      console.error("Failed to submit staff map work photos:", submitError);
      setError(submitError.message || translate("staff_dashboard.map_verification_send_error"));
    } finally {
      setIsSaving(false);
    }
  };

  if (["verified", "resolved", "closed", "under verification", "under review", "submitted"].includes(status)) {
    return null;
  }

  const formDialog = isFormOpen && formPortalContainer
    ? createPortal(
        <div
          ref={formOverlayRef}
          className={`sd-map-work-form-overlay${formPortalContainer !== document.body ? " is-map-fullscreen" : ""}`}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeForm();
          }}
        >
          <form
            className="sd-map-work-form"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sd-map-work-form-title"
            onSubmit={submitWorkPhotos}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="sd-map-work-form-header">
              <h2 id="sd-map-work-form-title">
                {translate("staff_dashboard.map_work_photo_form_title")}
              </h2>
              <button
                type="button"
                className="sd-map-work-form-close"
                onClick={() => closeForm()}
                disabled={isSaving}
                aria-label={translate("staff_dashboard.map_close_form")}
              >
                ×
              </button>
            </header>

            <section className="sd-map-work-form-fields">
              <div className="sd-map-work-form-field">
                <label htmlFor={`staff-work-complaint-${complaint.id}`}>
                  {translate("staff_dashboard.map_complaint_number")}
                </label>
                <input
                  id={`staff-work-complaint-${complaint.id}`}
                  type="text"
                  value={complaint.complaintNumber || "—"}
                  readOnly
                />
              </div>
              <div className="sd-map-work-form-field">
                <label htmlFor={`staff-work-name-${complaint.id}`}>
                  {translate("staff_dashboard.map_staff_name")}
                </label>
                <input
                  id={`staff-work-name-${complaint.id}`}
                  type="text"
                  value={displayedStaffName}
                  readOnly
                />
              </div>
              <div className="sd-map-work-form-field">
                {hasCoordinates && (
                  <div
                    className="sd-map-work-form-map"
                    role="region"
                    aria-label={translate("staff_dashboard.map_pin_location")}
                  >
                    <MapContainer
                      center={mapPosition}
                      zoom={14}
                      zoomSnap={0.05}
                      scrollWheelZoom
                      touchZoom
                      doubleClickZoom
                      dragging
                      zoomControl={false}
                      keyboard
                    >
                      {mapTypeId === "satellite" ? (
                        <>
                          <TileLayer
                            attribution="Tiles &copy; Esri"
                            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                          />
                          <TileLayer
                            attribution="Labels &copy; Esri"
                            url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
                          />
                        </>
                      ) : (
                        <TileLayer
                          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                        />
                      )}
                      {boundaryGeoJson && (
                        <GeoJSON
                          data={boundaryGeoJson}
                          style={{
                            color: "#d21919",
                            opacity: 1,
                            weight: 3,
                            fillOpacity: 0,
                          }}
                          interactive={false}
                        />
                      )}
                      <Marker
                        position={mapPosition}
                        icon={workPhotoMarkerIcon}
                        title={translate("staff_dashboard.map_pin_location")}
                        eventHandlers={workPhotoMarkerEvents}
                      />
                      <StaffWorkPhotoMapBounds
                        boundaryGeoJson={boundaryGeoJson}
                        position={mapPosition}
                      />
                      <StaffWorkPhotoMapControls
                        mapTypeId={mapTypeId}
                        onMapTypeChange={setMapTypeId}
                        translate={translate}
                      />
                    </MapContainer>
                  </div>
                )}
                {!hasCoordinates && locationValue && (
                  <div className="sd-map-work-form-location-fallback">
                    {locationValue}
                  </div>
                )}
              </div>
            </section>

            <section
              className={`sd-map-work-form-photos${photos.length > 0 ? " has-photos" : " is-empty"}`}
            >
              <h3>{translate("staff_dashboard.map_upload_work_photo")}</h3>
              <div className="sd-map-work-form-photo-actions">
                <button
                  type="button"
                  onClick={openRearCamera}
                  disabled={
                    isSaving ||
                    isCapturing ||
                    photos.length >= STAFF_MAP_MAX_WORK_PHOTOS
                  }
                >
                  {translate("staff_dashboard.map_open_camera")}
                </button>
                <button
                  type="button"
                  className="sd-map-work-form-secondary"
                  onClick={openFilePicker}
                  disabled={isSaving || photos.length >= STAFF_MAP_MAX_WORK_PHOTOS}
                >
                  {translate("staff_dashboard.map_choose_photos")}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp"
                  multiple
                  onChange={handleFileSelection}
                  disabled={isSaving || photos.length >= STAFF_MAP_MAX_WORK_PHOTOS}
                  hidden
                />
              </div>

              {photos.length > 0 && (
                <div className="sd-map-work-form-photo-grid">
                  {photos.map((photo, index) => (
                    <div className="sd-map-work-form-photo-card" key={photo.id}>
                      <img
                        src={photo.preview}
                        alt={translate("staff_dashboard.map_after_work_photo")}
                      />
                      <span>
                        {translate("staff_dashboard.map_photo_number", {
                          number: index + 1,
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() => removePhoto(photo.id)}
                        disabled={isSaving}
                        aria-label={translate("staff_dashboard.map_remove_photo", {
                          number: index + 1,
                        })}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {error && <small className="sd-map-work-error" role="alert">{error}</small>}
              {cameraError && !isCameraOpen && (
                <small className="sd-map-work-error" role="alert">{cameraError}</small>
              )}
            </section>

            <footer className="sd-map-work-form-footer">
              <button
                type="submit"
                className="sd-map-work-form-submit"
                disabled={isSaving || photos.length === 0}
              >
                {isSaving
                  ? translate("staff_dashboard.map_sending")
                  : translate("staff_dashboard.map_send_verification")}
                {!isSaving && <span aria-hidden="true">→</span>}
              </button>
            </footer>
          </form>

          {isCameraOpen && (
            <div
              className="sd-map-work-camera-overlay"
              role="dialog"
              aria-modal="true"
              aria-label={translate("staff_dashboard.map_camera_title")}
            >
              <div className="sd-map-work-camera-topbar">
                <button type="button" onClick={stopRearCamera}>
                  {translate("staff_dashboard.map_cancel_upload")}
                </button>
                <span>{translate("staff_dashboard.map_camera_title")}</span>
              </div>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                aria-label={translate("staff_dashboard.map_camera_title")}
              />
              <canvas ref={canvasRef} hidden />
              {cameraError && (
                <div className="sd-map-work-camera-error" role="alert">
                  {cameraError}
                </div>
              )}
              <div className="sd-map-work-camera-controls">
                <span>
                  {translate("staff_dashboard.map_photo_count", {
                    count: photos.length,
                    max: STAFF_MAP_MAX_WORK_PHOTOS,
                  })}
                </span>
                <button
                  type="button"
                  className="sd-map-work-camera-shutter"
                  onClick={captureRearPhoto}
                  disabled={
                    isCapturing ||
                    photos.length >= STAFF_MAP_MAX_WORK_PHOTOS
                  }
                  aria-label={translate("staff_dashboard.map_take_photo")}
                >
                  <span />
                </button>
                <span aria-hidden="true">📷</span>
              </div>
            </div>
          )}
        </div>,
        formPortalContainer
      )
    : null;

  return (
    <>
      <div className="sd-map-work-upload" ref={uploadTriggerRef}>
        <button
          type="button"
          className="sd-map-work-upload-trigger"
          onClickCapture={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setError("");
            setCameraError("");
            setFormPortalContainer(resolveFormPortalContainer(event.currentTarget));
            setIsFormOpen(true);
          }}
        >
          {translate("staff_dashboard.map_upload_work_photo")}
        </button>
      </div>
      {formDialog}
    </>
  );
};

/* ============================================
   MAIN COMPONENT
   ============================================ */
const StaffDashboard = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const staffStages = t('lifecycle.staff_stages', { returnObjects: true });
  const translateStaffPriority = (priority) => {
    const keys = {
      Critical: "priorityCritical",
      Urgent: "priorityUrgent",
      Normal: "priorityNormal",
      High: "priorityHigh",
      Medium: "priorityMedium",
      Low: "priorityLow",
    };
    const key = keys[String(priority || "").trim()];
    return key
      ? t(`assignedComplaints.${key}`, { defaultValue: priority })
      : priority;
  };
  const translateStaffTableStatus = (status) => {
    const normalized = String(status || "").trim().toLowerCase().replace(/[_-]+/g, " ");
    const statusKeys = {
      new: "statusNew",
      pending: "statusPending",
      assigned: "statusAssigned",
      "under action": "statusAssigned",
      "in progress": "statusInProgress",
      "under review": "statusUnderReview",
      "under verification": "statusUnderVerification",
      "work completed": "statusWorkCompleted",
      verified: "statusVerified",
      resolved: "statusResolved",
      closed: "statusClosed",
      rejected: "statusRejected",
    };
    const key = statusKeys[normalized];
    return key
      ? t(`assignedComplaints.${key}`, { defaultValue: status })
      : status;
  };
  const [mapClientId] = useState(getHomeMapClientId);

  const storedUser = getStoredUser();
  const [staff, setStaff] = useState({
    name: storedUser.name || "",
    role: storedUser.designation || storedUser.role || "",
    contact: storedUser.contact || storedUser.mobile || "",
    ward: storedUser.assignedArea || "",
    staffId: storedUser.staffId || "",
    department: storedUser.department || "",
    email: storedUser.email || "",
    joinDate: storedUser.joiningDate || "",
    profilePhoto: storedUser.profilePhoto || "",
  });

  const [complaints, setComplaints] = useState([]);
  const [newComplaints, setNewComplaints] = useState([]);
  const [newComplaintsError, setNewComplaintsError] = useState("");
  const [allAssignedComplaints, setAllAssignedComplaints] = useState([]);
  const [assignedComplaintsError, setAssignedComplaintsError] = useState("");
  const [notifications, setNotifications] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [dashboardDetailsComplaint, setDashboardDetailsComplaint] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [boundaryGeoJson, setBoundaryGeoJson] = useState(null);
  const [boundaryError, setBoundaryError] = useState(false);
  const [mapReportedRange, setMapReportedRange] = useState("all");
  const [mapStatusFilter, setMapStatusFilter] = useState("All");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  // Sidebar: "All Complaints" group open/closed
  const [complaintsOpen, setComplaintsOpen] = useState(true);

  // Which sidebar item is currently selected (drives the highlight)
  const [activeNav, setActiveNav] = useState(() => (
    sessionStorage.getItem(STAFF_DASHBOARD_VIEW_KEY) === "notifications"
      ? "notifications"
      : "dashboard"
  ));

  const [showProfile, setShowProfile] = useState(false);
  const [showAssignedComplaints, setShowAssignedComplaints] = useState(false);
  const [showNewComplaints, setShowNewComplaints] = useState(false);
  const [showAllAssignedComplaints, setShowAllAssignedComplaints] = useState(false);
  const [showAllAssignedInDashboard, setShowAllAssignedInDashboard] = useState(false);
  const [showComplaintDetails, setShowComplaintDetails] = useState(false);
  const [showCompletedWork, setShowCompletedWork] = useState(false);
  const [showRejectedComplaints, setShowRejectedComplaints] = useState(false);
  const [showPhysicalInspection, setShowPhysicalInspection] = useState(false);
  const [showActionWorkManagement, setShowActionWorkManagement] = useState(false);
  const [showComplaintStatus, setShowComplaintStatus] = useState(false);
  const [showComplaintHistory, setShowComplaintHistory] = useState(false);
  const [showNotifications, setShowNotifications] = useState(
    () => sessionStorage.getItem(STAFF_DASHBOARD_VIEW_KEY) === "notifications"
  );
  const [notificationToOpen, setNotificationToOpen] = useState(null);

  useEffect(() => {
    const savedView = sessionStorage.getItem(STAFF_DASHBOARD_VIEW_KEY);
    if (!savedView || savedView === "dashboard" || savedView === "notifications") return;

    const viewRestorers = {
      profile: [setShowProfile, "profile"],
      new: [setShowNewComplaints, "new"],
      my: [setShowAssignedComplaints, "my"],
      action: [setShowActionWorkManagement, "action"],
      completed: [setShowCompletedWork, "completed"],
      rejected: [setShowRejectedComplaints, "rejected"],
      history: [setShowComplaintHistory, "history"],
      notifications: [setShowNotifications, "notifications"],
      "physical-inspection": [setShowPhysicalInspection, "physical-inspection"],
      "all-assigned": [setShowAllAssignedComplaints, "all-assigned"],
    };
    const restorer = viewRestorers[savedView];
    if (!restorer) return;
    closeAllViews();
    restorer[0](true);
    setActiveNav(restorer[1]);
  }, []);
  const [showLocationMap, setShowLocationMap] = useState(false);

  // Close every sub-view
  const closeAllViews = () => {
    setShowProfile(false);
    setShowAssignedComplaints(false);
    setShowNewComplaints(false);
    setShowAllAssignedComplaints(false);
    setShowComplaintDetails(false);
    setShowCompletedWork(false);
    setShowRejectedComplaints(false);
    setShowPhysicalInspection(false);
    setShowActionWorkManagement(false);
    setShowComplaintStatus(false);
    setShowComplaintHistory(false);
    setShowNotifications(false);
    setShowLocationMap(false);
  };

  const openView = (setter) => {
    closeAllViews();
    setter(true);
  };

  // Open a sub-view AND mark its sidebar item as active
  const selectView = (view, setter) => {
    setActiveNav(view);
    sessionStorage.setItem(STAFF_DASHBOARD_VIEW_KEY, view);
    openView(setter);
  };

  // Back to the main dashboard (sidebar stays)
  const returnToDashboard = () => {
    closeAllViews();
    setActiveNav("dashboard");
    sessionStorage.removeItem(STAFF_DASHBOARD_VIEW_KEY);
  };

  useEffect(() => {
    if (!location.state?.openProfile) return;
    selectView("profile", setShowProfile);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);

  useEffect(() => {
    if (!dashboardDetailsComplaint) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setDashboardDetailsComplaint(null);
    };
    document.addEventListener("keydown", closeOnEscape);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = "";
    };
  }, [dashboardDetailsComplaint]);

  useEffect(() => {
    let active = true;
    const fetchBoundary = async () => {
      try {
        const response = await fetch("/boundaries/hinjavadi.geojson");
        const boundary = await response.json();
        if (
          !response.ok ||
          boundary?.type !== "FeatureCollection" ||
          !Array.isArray(boundary.features) ||
          !boundary.features.some((feature) =>
            ["Polygon", "MultiPolygon"].includes(feature?.geometry?.type)
          )
        ) throw new Error("Unable to load the Hinjawadi boundary GeoJSON");
        if (active) {
          setBoundaryGeoJson(boundary);
          setBoundaryError(false);
        }
      } catch (error) {
        console.error("Failed to fetch staff map boundary:", error);
        if (active) setBoundaryError(true);
      }
    };
    fetchBoundary();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const loadDashboard = async () => {
      try {
        const user = getStoredUser();
        const data = await fetchDashboard("staff", getUserId(user));
        if (!active) return;
        if (data.profile) {
          setStaff((current) => ({
            ...current,
            ...data.profile,
            contact: data.profile.contact || data.profile.mobile || current.contact,
            staffId: data.profile.staffId || current.staffId,
            role: data.profile.designation || data.profile.role || current.role,
            ward: data.profile.assignedArea || current.ward,
            joinDate: data.profile.joiningDate || current.joinDate,
          }));
        }
        const mapped = (data.complaints || []).map(mapStaffComplaint);
        setComplaints((current) => {
          const existing = new Map(current.map((complaint) => [complaint.id, complaint]));
          return mapped.map((complaint) => {
            const previous = existing.get(complaint.id);
            return previous && JSON.stringify(previous) === JSON.stringify(complaint)
              ? previous
              : complaint;
          });
        });
        setSelectedId((currentId) => mapped.some((complaint) => complaint.id === currentId)
          ? currentId
          : mapped[0]?.id || null);
        setNotifications(data.notifications || []);
      } catch (error) {
        if (active) console.error("Failed to load staff dashboard:", error);
      }
    };
    loadDashboard();
    const refreshTimer = window.setInterval(loadDashboard, 30000);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadNewComplaints = async () => {
      try {
        const result = await fetchStaffNewComplaints(getUserId(getStoredUser()));
        if (!active) return;
        setNewComplaints((result.complaints || []).map(mapStaffComplaint));
        setNewComplaintsError("");
      } catch (error) {
        if (!active) return;
        console.error("Failed to load unassigned complaints for staff:", error);
        setNewComplaintsError(error.message || "Unable to load new complaints.");
      }
    };
    loadNewComplaints();
    const refreshTimer = window.setInterval(loadNewComplaints, 30000);
    return () => { active = false; window.clearInterval(refreshTimer); };
  }, []);

  useEffect(() => {
    let active = true;
    const loadAllAssignedComplaints = async () => {
      try {
        const result = await fetchStaffAssignedComplaints(getUserId(getStoredUser()));
        if (!active) return;
        setAllAssignedComplaints((result.complaints || []).map(mapStaffComplaint));
        setAssignedComplaintsError("");
      } catch (error) {
        if (!active) return;
        console.error("Failed to load all staff-assigned complaints:", error);
        setAssignedComplaintsError(error.message || "Unable to load assigned complaints.");
      }
    };
    loadAllAssignedComplaints();
    const refreshTimer = window.setInterval(loadAllAssignedComplaints, 30000);
    return () => { active = false; window.clearInterval(refreshTimer); };
  }, []);

  // Keep the complaints dropdown open whenever one of its pages is active
  useEffect(() => {
    if (complaintNavKeys.includes(activeNav)) setComplaintsOpen(true);
  }, [activeNav]);

  const scrollTo = (id) => {
    const element = document.getElementById(id);
    if (element) element.scrollIntoView({ behavior: "smooth" });
  };

  const initials = staff.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

  const currentStaffId = String(staff._id || getUserId(storedUser) || "").trim().toLowerCase();
  const assignedComplaints = complaints.filter((complaint) => {
    const assignedStaffId = String(complaint.assignedStaffId || "").trim().toLowerCase();
    if (assignedStaffId) return assignedStaffId === currentStaffId;
    return [staff.name, staff.staffId, currentStaffId].some(
      (identifier) => identifier && String(complaint.assignedStaff || "").trim().toLowerCase() === String(identifier).trim().toLowerCase()
    );
  });
  const completedWorkComplaints = complaints.filter(isApprovedCompletedWork);
  const rejectedComplaints = complaints.filter((complaint) => {
    if (String(complaint.status || "").trim().toLowerCase() !== "rejected") return false;
    const assignedStaffId = String(complaint.assignedStaffId || "").trim().toLowerCase();
    if (assignedStaffId) return assignedStaffId === currentStaffId;
    return [staff.name, staff.staffId, currentStaffId].some(
      (identifier) => identifier && String(complaint.assignedStaff || "").trim().toLowerCase() === String(identifier).trim().toLowerCase()
    );
  });
  const staffActionComplaints = complaints.filter((complaint) => {
    const status = String(complaint.status || "").trim().toLowerCase();
    if (!["assigned", "under action", "in progress", "rejected"].includes(status)) return false;
    const assignedStaffId = String(complaint.assignedStaffId || "").trim().toLowerCase();
    if (assignedStaffId) return assignedStaffId === currentStaffId;
    return [staff.name, staff.staffId, currentStaffId].some(
      (identifier) => identifier && String(complaint.assignedStaff || "").trim().toLowerCase() === String(identifier).trim().toLowerCase()
    );
  });

  const overviewStats = [
    { label: t('staff_dashboard.assigned_complaints'), value: complaints.length, icon: "🗂️", tone: "navy" },
    { label: t('staff_dashboard.active_assignments', 'Active Assignments'), value: assignedComplaints.filter((c) => !["Verified", "Resolved", "Closed"].includes(c.status)).length, icon: "🆕", tone: "navy" },
    { label: t('staff_dashboard.under_inspection', 'Under Inspection'), value: complaints.filter((c) => ["Assigned", "Under Action"].includes(c.status)).length, icon: "🔍", tone: "amber" },
    { label: t('staff_dashboard.work_in_progress', 'Work in Progress'), value: complaints.filter((c) => c.status === "In Progress").length, icon: "⚙️", tone: "orange" },
    { label: t('staff_dashboard.pending_verification', 'Pending Verification'), value: complaints.filter((c) => c.status === "Under Verification").length, icon: "⏳", tone: "amber" },
    { label: t('staff_dashboard.completed_work', 'Completed Work'), value: complaints.filter((c) => ["Verified", "Resolved", "Closed"].includes(c.status)).length, icon: "✅", tone: "green" },
  ];

  // Every complaint-related tab lives inside one "All Complaints" group
  const complaintTabs = [
    { key: "new", icon: "🆕", label: t('staff_dashboard.new_complaints'), setter: setShowNewComplaints, badge: newComplaints.length },
    { key: "my", icon: "🗂️", label: t('staff_dashboard.my_complaints'), setter: setShowAssignedComplaints, badge: staffActionComplaints.length },
    { key: "action", icon: "⚙️", label: t('staff_dashboard.action_work_management'), setter: setShowActionWorkManagement, badge: staffActionComplaints.length },
    { key: "completed", icon: "✅", label: t('staff_dashboard.completed_work', 'Completed Work'), setter: setShowCompletedWork, badge: completedWorkComplaints.length },
    { key: "rejected", icon: "🔄", label: t('staff_dashboard.rejected_complaints', 'Rejected Complaints'), setter: setShowRejectedComplaints, badge: rejectedComplaints.length },
    { key: "history", icon: "🕘", label: t('staff_dashboard.complaint_history'), setter: setShowComplaintHistory },
  ];

  const staffMapComplaints = useMemo(
    () => complaints
      .filter((complaint) => {
        const latitude = Number(complaint.coordinates?.latitude);
        const longitude = Number(complaint.coordinates?.longitude);
        return complaint.coordinates?.latitude !== null &&
          complaint.coordinates?.latitude !== undefined &&
          complaint.coordinates?.latitude !== "" &&
          complaint.coordinates?.longitude !== null &&
          complaint.coordinates?.longitude !== undefined &&
          complaint.coordinates?.longitude !== "" &&
          Number.isFinite(latitude) &&
          latitude >= -90 &&
          latitude <= 90 &&
          Number.isFinite(longitude) &&
          longitude >= -180 &&
          longitude <= 180;
      })
      .map((complaint) => ({
        ...complaint,
        lat: Number(complaint.coordinates.latitude),
        lng: Number(complaint.coordinates.longitude),
      })),
    [complaints]
  );
  const staffMapCenter = staffMapComplaints.length
    ? { lat: staffMapComplaints[0].lat, lng: staffMapComplaints[0].lng }
    : { lat: 18.5913, lng: 73.7389 };
  const mapStatusOptions = ["All", "Assigned", "Under Verification", "Resolved", "Rejected"];
  const filteredStaffMapComplaints = useMemo(() => staffMapComplaints
    .filter((complaint) => {
      if (mapStatusFilter === "All") return true;
      if (mapStatusFilter === "Under Verification") return isComplaintAwaitingVerification(complaint);
      if (mapStatusFilter === "Assigned") {
        return getComplaintMapPinType(complaint) === "assigned" &&
          !isComplaintAwaitingVerification(complaint) &&
          !isComplaintReworkRequested(complaint);
      }
      if (mapStatusFilter === "New") {
        return getComplaintMapPinType(complaint) === "open";
      }
      if (mapStatusFilter === "Resolved") return getComplaintMapPinType(complaint) === "resolved";
      if (mapStatusFilter === "Rejected") return isComplaintReworkRequested(complaint);
      return false;
    })
    .filter((complaint) => isWithinReportedRange(complaint, mapReportedRange))
    .map((complaint) => ({
      ...complaint,
      lat: Number(complaint.lat),
      lng: Number(complaint.lng),
    })), [mapReportedRange, mapStatusFilter, staffMapComplaints]);

  const normalizedSearchTerm = searchTerm.toLowerCase();
  const filteredComplaints = complaints.filter((c) =>
    String(c.complaintNumber || "").toLowerCase().includes(normalizedSearchTerm) ||
    String(c.issue || "").toLowerCase().includes(normalizedSearchTerm) ||
    String(c.location || "").toLowerCase().includes(normalizedSearchTerm) ||
    String(c.citizenName || "").toLowerCase().includes(normalizedSearchTerm) ||
    String(c.assignedStaff || "").toLowerCase().includes(normalizedSearchTerm) ||
    String(c.assignedVerifier || "").toLowerCase().includes(normalizedSearchTerm) ||
    String(c.status || "").toLowerCase().includes(normalizedSearchTerm)
  );

  const applyComplaintUpdate = (id, updatedComplaint) => {
    if (!updatedComplaint) return;
    const mappedComplaint = mapStaffComplaint(updatedComplaint);
    setComplaints((current) => current.map((complaint) => (
      complaint.id === id ? { ...complaint, ...mappedComplaint } : complaint
    )));
  };

  const handleDeleteDraft = (id) => {
    setComplaints(complaints.filter((c) => c.id !== id));
    setConfirmDeleteId(null);
    if (selectedId === id && complaints.length > 1) {
      setSelectedId(complaints.find((c) => c.id !== id).id);
    }
  };

  const handleLogout = () => {
    if (window.confirm(t('staff_dashboard.confirm_logout'))) {
      localStorage.removeItem("user");
      localStorage.removeItem("token");
      localStorage.removeItem("staffData");
      window.location.href = "/login";
    }
  };

  const handleUpdateProfile = async (updatedStaff) => {
    try {
      const data = await updateDashboardProfile(getUserId(storedUser), {
        name: updatedStaff.name, designation: updatedStaff.role, assignedArea: updatedStaff.ward,
        contact: updatedStaff.contact, email: updatedStaff.email,
      });
      setStaff((current) => ({
        ...current, ...updatedStaff, ...(data.user || {}),
        role: data.user?.designation || updatedStaff.role, staffId: current.staffId, department: current.department,
      }));
    } catch (error) { console.error("Failed to update staff profile:", error); throw error; }
  };

  const handleSaveInspection = async (complaintId, formData) => {
    try {
      const result = await updateDashboardComplaint(complaintId, {
        status: ["New", "Pending", "Under Action", "In Progress", "Under Verification", "Resolved"][formData.newStage],
        inspection: {
          inspectionDate: formData.inspectionDate, completionDate: formData.completionDate,
          remarks: formData.remarks, actionTaken: formData.actionTaken,
          sitePhoto: formData.sitePhoto, completionPhoto: formData.completionPhoto,
        },
      });
      applyComplaintUpdate(complaintId, result.complaint);
      return result;
    } catch (error) { console.error("Failed to save physical inspection:", error); throw error; }
  };

  const handleUpdateWork = async (complaintId, formData) => {
    try {
      const complaint = complaints.find((item) => String(item.id) === String(complaintId));
      const result = await updateDashboardComplaint(complaintId, {
        status: ["New", "Pending", "Under Action", "In Progress", "Under Verification", "Resolved"][formData.newStage],
        inspection: {
          inspectionDate: formData.inspectionDate || "", completionDate: formData.completionDateTime,
          remarks: formData.remarks, actionTaken: formData.actionTaken,
          sitePhoto: complaint?.inspection?.sitePhoto || "", completionPhoto: formData.afterPhoto,
        },
      });
      applyComplaintUpdate(complaintId, result.complaint);
      return result;
    } catch (error) { console.error("Failed to save work update:", error); throw error; }
  };

  const handleSubmitMapWorkForVerification = async (complaintId, afterPhotos) => {
    const complaint = complaints.find((item) => String(item.id) === String(complaintId));
    if (!complaint) throw new Error(t("staff_dashboard.map_complaint_not_found"));
    const completionPhotos = Array.isArray(afterPhotos) ? afterPhotos : [afterPhotos];
    if (
      completionPhotos.length < 1 ||
      completionPhotos.length > STAFF_MAP_MAX_WORK_PHOTOS ||
      completionPhotos.some((photo) => typeof photo !== "string" || !photo.trim())
    ) {
      throw new Error(t("staff_dashboard.map_after_photo_required"));
    }
    const result = await updateDashboardComplaint(complaintId, {
      status: "Under Verification",
      inspection: {
        ...(complaint.inspection || {}),
        completionDate: new Date().toISOString(),
        completionPhoto: completionPhotos[0],
        completionPhotos,
      },
    });
    applyComplaintUpdate(complaintId, result.complaint);
    return result;
  };

  const handleResubmitRework = async (complaintId, reworkData) => {
    const complaint = complaints.find((item) => String(item.id) === String(complaintId));
    if (!complaint) throw new Error(t("staff_dashboard.map_complaint_not_found"));
    const result = await updateDashboardComplaint(complaintId, {
      status: "Under Verification",
      inspection: {
        ...(complaint.inspection || {}),
        completionDate: new Date().toISOString(),
        completionPhoto: reworkData.afterPhoto,
        completionPhotos: reworkData.afterPhoto ? [reworkData.afterPhoto] : [],
        actionTaken: reworkData.actionTaken,
      },
    });
    applyComplaintUpdate(complaintId, result.complaint);
    return result;
  };

  const handleSubmitStaffWorkForVerification = async (complaintId, workData) => {
    const complaint = complaints.find((item) => String(item.id) === String(complaintId));
    if (!complaint) throw new Error(t("staff_dashboard.map_complaint_not_found"));
    const status = String(complaint.status || "").trim().toLowerCase();
    if (["under verification", "under review", "submitted", "verified", "approved", "resolved", "closed"].includes(status)) {
      throw new Error(t("staff_dashboard.work_not_available_for_verification", "This complaint cannot be submitted for verification again."));
    }
    const result = await updateDashboardComplaint(complaintId, {
      status: "Under Verification",
      inspection: {
        ...(complaint.inspection || {}),
        completionDate: new Date().toISOString(),
        completionPhoto: workData.afterPhoto,
        completionPhotos: workData.afterPhoto ? [workData.afterPhoto] : [],
        actionTaken: workData.actionTaken,
      },
    });
    applyComplaintUpdate(complaintId, result.complaint);
    return result;
  };

  const handleMarkAsRead = async (id) => {
    await markDashboardNotificationRead(id);
    setNotifications((current) => current.map((notification) => (
      notification.id === id ? { ...notification, isRead: true } : notification
    )));
  };

  const handleMarkAllRead = async () => {
    const unread = notifications.filter((notification) => !notification.isRead);
    const results = await Promise.allSettled(unread.map((notification) => markDashboardNotificationRead(notification.id)));
    const successfulIds = new Set(results.flatMap((result, index) => result.status === "fulfilled" ? [unread[index].id] : []));
    setNotifications((current) => current.map((notification) => (
      successfulIds.has(notification.id) ? { ...notification, isRead: true } : notification
    )));
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length) console.error("Failed to mark some staff notifications as read:", failures);
  };

  /* ============================================
   ✅ SIDEBAR (shared by the dashboard AND every sub-view)
   ============================================ */
  const sidebarMarkup = (
    <aside className="sd-sidebar">
      <div className="sd-sb-brand">
        <a href="https://myroadindia.com/" target="_blank" rel="noopener noreferrer" className="sd-sb-logo sd-sb-logo-button" aria-label="MyRoad India website">
          <img src={logo} alt="My Road India Logo" />
        </a>
        <div>
          <b>{t('staff_dashboard.brand')}</b>
          <span>{t('staff_dashboard.staff_portal')}</span>
        </div>
      </div>

      <div className="sd-sb-label">{t('staff_dashboard.overview')}</div>
      <nav className="sd-sb-nav">
        <button
          type="button"
          className={`sd-sb-link ${activeNav === "dashboard" ? "active" : ""}`}
          onClick={() => { returnToDashboard(); scrollTo("sd-top"); }}
        >
          <span className="sd-sb-ic">📊</span>
          <span className="sd-sb-text">{t('staff_dashboard.dashboard')}</span>
        </button>
        <button
          type="button"
          className={`sd-sb-link ${activeNav === "profile" ? "active" : ""}`}
          onClick={() => selectView("profile", setShowProfile)}
        >
          <span className="sd-sb-ic">👤</span>
          <span className="sd-sb-text">{t('staff_dashboard.my_profile')}</span>
        </button>
      </nav>

      <div className="sd-sb-label">{t('staff_dashboard.complaints', 'Complaints')}</div>
      <nav className="sd-sb-nav">
        <div className={`sd-sb-group ${complaintsOpen ? "open" : ""} ${complaintNavKeys.includes(activeNav) ? "has-active" : ""}`}>
          <button
            type="button"
            className="sd-sb-link sd-sb-group-toggle"
            onClick={() => setComplaintsOpen((open) => !open)}
            aria-expanded={complaintsOpen}
          >
            <span className="sd-sb-ic">📋</span>
            <span className="sd-sb-text">{t('staff_dashboard.all_complaints', 'All Complaints')}</span>
            <span className="sd-sb-badge">{newComplaints.length}</span>
            <span className="sd-sb-chevron" aria-hidden="true">▾</span>
          </button>

          <div className="sd-sb-sub">
            <div className="sd-sb-sub-inner">
              {complaintTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  className={`sd-sb-link sd-sb-sublink ${activeNav === tab.key ? "active" : ""}`}
                  onClick={() => selectView(tab.key, tab.setter)}
                >
                  <span className="sd-sb-ic">{tab.icon}</span>
                  <span className="sd-sb-text">{tab.label}</span>
                  {tab.badge !== undefined && <span className="sd-sb-badge">{tab.badge}</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      </nav>

      <div className="sd-sb-label">{t('staff_dashboard.activity_alerts')}</div>
      <nav className="sd-sb-nav">
        <button
          type="button"
          className={`sd-sb-link ${activeNav === "notifications" ? "active" : ""}`}
          onClick={() => { setNotificationToOpen(null); selectView("notifications", setShowNotifications); }}
        >
          <span className="sd-sb-ic">🔔</span>
          <span className="sd-sb-text">{t('staff_dashboard.notifications')}</span>
          <span className="sd-sb-badge">{notifications.filter((n) => !n.isRead).length}</span>
        </button>
        <button type="button" className="sd-sb-link" onClick={handleLogout} style={{ color: "#ff6b6b", marginTop: "8px" }}>
          <span className="sd-sb-ic">🚪</span>
          <span className="sd-sb-text">{t('staff_dashboard.logout')}</span>
        </button>
      </nav>

      <div className="sd-sb-footer">
        <div className="sd-sb-user">
          <div className="sd-sb-avatar">{staff.profilePhoto ? <img src={toMediaUrl(staff.profilePhoto)} alt="Profile" /> : initials}</div>
          <div className="sd-sb-user-info"><b>{staff.name}</b><span>{staff.email}</span></div>
        </div>
        <div className="sd-sb-ward">{staff.role} · {staff.ward}</div>
      </div>
    </aside>
  );

  /* ============================================
   ✅ SUB-VIEW WRAPPER: sidebar stays on the left,
   the clicked page opens in the right-hand area.
   If a page component draws its own sidebar/topbar, the CSS
   block at the end of staffdashboard.css hides it.
   ============================================ */
  const renderWithSidebar = (content) => (
    <div className="sd-shell">
      {sidebarMarkup}
      <div className="sd-main">
        <div className="sd-topbar sd-topbar-end">
          <div className="sd-tb-user">
            <div className="sd-tb-avatar">{staff.profilePhoto ? <img src={toMediaUrl(staff.profilePhoto)} alt="Profile" /> : initials}</div>
            <div><b>{staff.name}</b><span>{staff.role}</span></div>
          </div>
        </div>
        <main className="sd-content sd-subview-content">{content}</main>
      </div>
    </div>
  );

  /* ============================================
   ✅ CONDITIONAL RENDERING (each page opens beside the sidebar)
   ============================================ */
  if (showProfile) return renderWithSidebar(<MyProfile initialStaff={staff} onBack={returnToDashboard} onUpdate={handleUpdateProfile} />);
  if (showAssignedComplaints) return renderWithSidebar(
    <AssignedComplaints
      complaints={staffActionComplaints}
      staffId={staff.staffId}
      staffName={staff.name}
      staffUserId={getUserId(storedUser)}
      onBack={returnToDashboard}
      submissionMode
      onSubmitWork={handleSubmitStaffWorkForVerification}
    />
  );
  if (showNewComplaints) return renderWithSidebar(<AssignedComplaints complaints={newComplaints} staffId={staff.staffId} staffName={staff.name} staffUserId={getUserId(storedUser)} onBack={returnToDashboard} newAssignments loadError={newComplaintsError} />);
  if (showAllAssignedComplaints) return renderWithSidebar(<AssignedComplaints complaints={allAssignedComplaints} staffId={staff.staffId} staffName={staff.name} staffUserId={getUserId(storedUser)} onBack={returnToDashboard} allAssigned loadError={assignedComplaintsError} />);
  if (showCompletedWork) return renderWithSidebar(<CompletedWork complaints={complaints.filter(isApprovedCompletedWork)} onBack={returnToDashboard} />);
  if (showRejectedComplaints) {
    const currentStaffId = String(staff._id || getUserId(storedUser) || "").trim().toLowerCase();
    const rejectedComplaints = complaints.filter((complaint) => {
      const status = String(complaint.status || "").trim().toLowerCase();
      const assignedStaffId = String(complaint.assignedStaffId || "").trim().toLowerCase();
      if (status !== "rejected") return false;
      if (assignedStaffId) return assignedStaffId === currentStaffId;
      return [staff.name, staff.staffId, currentStaffId].some((value) =>
        String(value || "").trim() &&
        String(complaint.assignedStaff || "").trim().toLowerCase() === String(value).trim().toLowerCase()
      );
    });
    return renderWithSidebar(
      <AssignedComplaints
        complaints={rejectedComplaints}
        staffId={staff.staffId}
        staffName={staff.name}
        staffUserId={getUserId(storedUser)}
        onBack={returnToDashboard}
        rejectedMode
        onResubmitRejected={handleResubmitRework}
      />
    );
  }
  if (showComplaintDetails) return renderWithSidebar(<ComplaintDetails complaints={complaints} onBack={returnToDashboard} />);
  if (showPhysicalInspection) return renderWithSidebar(<PhysicalInspection complaints={complaints} onBack={returnToDashboard} onSaveInspection={handleSaveInspection} />);
  if (showActionWorkManagement) return renderWithSidebar(<ActionWorkManagement complaints={staffActionComplaints} onBack={returnToDashboard} onUpdateWork={handleUpdateWork} />);
  if (showComplaintStatus) return renderWithSidebar(<ComplaintStatus complaints={complaints} onBack={returnToDashboard} onWorkUpdate={handleUpdateWork} />);
  if (showComplaintHistory) return renderWithSidebar(<ComplaintHistory complaints={complaints} selectedId={selectedId} onBack={returnToDashboard} />);
  if (showNotifications) return renderWithSidebar(<Notifications notifications={notifications} initialSelectedNotification={notificationToOpen} onInitialSelectionHandled={() => setNotificationToOpen(null)} onBack={returnToDashboard} onMarkAsRead={handleMarkAsRead} onMarkAllRead={handleMarkAllRead} />);
  if (showLocationMap) return renderWithSidebar(<LocationMap complaints={complaints} ward={staff.ward} onBack={returnToDashboard} />);

  /* ============================================
   ✅ MAIN DASHBOARD RENDER
   ============================================ */
  return (
    <div className="sd-shell">
      {sidebarMarkup}

      <div className="sd-main" id="sd-top">
        <div className="sd-topbar">
          <div className="sd-search">
            <input type="text" placeholder={t('staff_dashboard.search_placeholder')} value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
          </div>
          <div className="sd-tb-actions">
            <button type="button" className="sd-icon-btn" aria-label={t('staff_dashboard.assigned_locations', { ward: staff.ward })} onClick={() => scrollTo("map-section")}>🗺️</button>
            <div className="sd-tb-user" id="sd-profile">
              <div className="sd-tb-avatar">{staff.profilePhoto ? <img src={toMediaUrl(staff.profilePhoto)} alt="Profile" /> : initials}</div>
              <div><b>{staff.name}</b><span>{staff.role}</span></div>
            </div>
          </div>
        </div>

        <div className="sd-content">
          <div className="sd-title-row">
            <div>
              <h1>{t('staff_dashboard.welcome_back', { name: staff.name.split(" ")[0] })}</h1>
              <p>{staff.role} · {staff.ward} · {staff.contact}</p>
            </div>
          </div>

          <div className="sd-stats-row">
            {overviewStats.map((stat, i) => (
              <div className={`sd-stat-card tone-${stat.tone}`} key={i}>
                <div className="sd-stat-ic">{stat.icon}</div>
                <div className="sd-stat-num">{stat.value}</div>
                <div className="sd-stat-label">{stat.label}</div>
              </div>
            ))}
          </div>

          <div className="sd-panel sd-assigned-table-panel" id="assigned-work" style={{ marginBottom: "16px" }}>
            <div className="sd-panel-head">
              <h3>{t('staff_dashboard.all_assigned_complaints', 'All Assigned Complaints')}</h3>
              <span className="sd-panel-link">{filteredComplaints.length} {t('staff_dashboard.total')}</span>
            </div>
            <div className="sd-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('staff_dashboard.col_complaint')}</th>
                    <th>{t('staff_dashboard.col_category')}</th>
                    <th>{t('staff_dashboard.col_location')}</th>
                    <th>{t('staff_dashboard.col_priority')}</th>
                    <th>{t('staff_dashboard.col_status')}</th>
                    <th>{t('staff_dashboard.col_assigned_staff')}</th>
                    <th>{t('staff_dashboard.col_actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(showAllAssignedInDashboard ? filteredComplaints : filteredComplaints.slice(0, 5)).map((c) => (
                    <React.Fragment key={c.id}>
                      <tr className={selectedId === c.id ? "sd-row-active" : ""} onClick={() => setSelectedId(c.id)}>
                        <td className="sd-mono">{c.complaintNumber}</td>
                        <td>
                          <div className="sd-cat">
                            <span className="sd-cat-dot" style={{ background: colorForCategory(c.category) }}></span>
                            {t(c.issue || c.issueType || c.category || 'assignedComplaints.notAvailable', {
                              defaultValue: c.issue || c.issueType || c.category || t('assignedComplaints.notAvailable'),
                            })}
                          </div>
                        </td>
                        <td>{c.location || t('staff_dashboard.location_pending')}</td>
                        <td><span className={`sd-badge sd-badge-${priorityTone[c.priority]}`}>{translateStaffPriority(c.priority)}</span></td>
                        <td><span className={`sd-badge sd-badge-${stageTone[c.stage] || "navy"}`}>{translateStaffTableStatus(getStaffDisplayStatus(c.status)) || staffStages[c.stage] || t('staff_dashboard.unknown')}</span></td>
                        <td>{c.assignedStaff || t('staff_dashboard.not_assigned')}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="sd-row-actions">
                            <button className="sd-btn-outline small" type="button" title={`View full details for ${c.complaintNumber}`} onClick={() => {
                              setSelectedId(c.id);
                              setDashboardDetailsComplaint(c);
                            }}>
                              {t('staff_dashboard.view_details')}
                            </button>
                            {c.stage === 0 && c.isDraft && (
                              <button className="sd-icon-btn small danger" type="button" onClick={() => setConfirmDeleteId(c.id)} title="Remove draft">🗑️</button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {confirmDeleteId === c.id && (
                        <tr className="sd-edit-row">
                          <td colSpan={7}>
                            <div className="sd-delete-confirm">
                              <span>{t('staff_dashboard.remove_draft_confirm')}</span>
                              <div>
                                <button className="sd-btn-outline small" type="button" onClick={() => setConfirmDeleteId(null)}>{t('staff_dashboard.no')}</button>
                                <button className="sd-btn-danger small" type="button" onClick={() => handleDeleteDraft(c.id)}>{t('staff_dashboard.yes_remove')}</button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            {filteredComplaints.length > 5 && (
              <div className="sd-assigned-table-footer">
                <button
                  className="sd-assigned-view-more"
                  type="button"
                  onClick={() => setShowAllAssignedInDashboard((showAll) => !showAll)}
                >
                  {showAllAssignedInDashboard
                    ? t('staff_dashboard.view_less', 'View Less')
                    : t('staff_dashboard.view_more', 'View More')}
                </button>
              </div>
            )}
          </div>

          <div className="sd-panel sd-map-panel" id="map-section" style={{ marginTop: "24px" }}>
              <div className="sd-panel-head sd-map-panel-head">
                <h3>{t('staff_dashboard.assigned_locations', { ward: staff.ward })}</h3>
                <span className="sd-map-head-hint">💡 {t("admin_dashboard.map_click_pin_legend")}</span>
                <span className="sd-panel-link">{t("admin_dashboard.complaints_on_map", { count: filteredStaffMapComplaints.length })}</span>
              </div>
              {boundaryError && (
                <div className="sd-map-error" role="alert">
                  {t("admin_dashboard.map_boundary_load_error")}
                </div>
              )}
              <div className="sd-map-container">
                <AdminComplaintsMap
                  complaints={filteredStaffMapComplaints}
                  center={staffMapCenter}
                  boundaryGeoJson={boundaryGeoJson}
                  mapClassName="sd-complaints-map"
                  detailedHomePopups
                  mapClientId={mapClientId}
                  showEmptyFilterMessage={false}
                  translate={t}
                  reportedRange={mapReportedRange}
                  onReportedRangeChange={setMapReportedRange}
                  mapStatusFilter={mapStatusFilter}
                  onMapStatusFilterChange={setMapStatusFilter}
                  statusOptions={mapStatusOptions}
                  onResetFilters={() => {
                    setMapStatusFilter("All");
                    setMapReportedRange("all");
                  }}
                  renderPopupActions={(complaint) => (
                    <StaffMapWorkUpload
                      key={`${complaint.id}-staff-work-upload`}
                      complaint={complaint}
                      onSubmitWork={handleSubmitMapWorkForVerification}
                      translate={t}
                      staffName={staff.name}
                      boundaryGeoJson={boundaryGeoJson}
                    />
                  )}
                />
              </div>
          </div>

        </div>
      </div>
      {dashboardDetailsComplaint && (
        <div
          className="sd-details-modal-overlay"
          role="presentation"
          onClick={() => setDashboardDetailsComplaint(null)}
        >
          <section
            className="sd-details-modal"
            role="dialog"
            aria-modal="true"
            aria-label={dashboardDetailsComplaint.complaintNumber || "Complaint details"}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="sd-details-modal-header">
              <h2>
                {t("assignedComplaints.completeComplaintDetails", {
                  number: dashboardDetailsComplaint.complaintNumber || t("assignedComplaints.notAvailable"),
                })}
              </h2>
              <button
                type="button"
                className="sd-details-modal-close"
                aria-label={t("assignedComplaints.close")}
                onClick={() => setDashboardDetailsComplaint(null)}
              >
                ×
              </button>
            </header>
            <div className="sd-details-modal-body">
              <StaffComplaintDetails
                complaint={dashboardDetailsComplaint}
                layout="split"
                showActivity={false}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default StaffDashboard;