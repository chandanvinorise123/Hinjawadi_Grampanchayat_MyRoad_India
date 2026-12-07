import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DomEvent, control as leafletControl, divIcon, geoJSON, latLngBounds } from "leaflet";
import { createPortal } from "react-dom";
import {
  GeoJSON,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  ZoomControl,
  useMap,
} from "react-leaflet";
import { toMediaUrl } from "../../utils/dashboardApi";
import { getPhotonFeatureLabel, PHOTON_API_URL } from "../../utils/photonGeocoding";
import {
  getComplaintRejectionActor,
  getComplaintMapMarkerScale,
  getComplaintMapMarkerSvg,
  getComplaintMapPinType,
  isComplaintAwaitingVerification,
  isComplaintReworkRequested,
} from "./complaintMapMarker";
import { HeatMapLayer } from "./HomeLeafletComplaintsMap";
import { HomeComplaintPopup } from "./HomeGoogleComplaintsMap";
import ComplaintMapPdfActions from "./ComplaintMapPdfActions";
import getHomeMapClientId from "../../utils/homeMapClientId";
import VerifierDecisionForm from "../../verifierprofiledashboard/VerifierDecisionForm";
import "./ComplaintLocationMap.css";
import "leaflet/dist/leaflet.css";

const statusOptionTranslationKeys = {
  New: "admin_dashboard.map_pin_new",
  Assigned: "admin_dashboard.map_pin_assigned",
  "Under Verification": "admin_dashboard.map_pin_verification",
  Verified: "verifier_dashboard.verified",
  Resolved: "admin_dashboard.map_pin_resolved",
  Rejected: "admin_dashboard.map_pin_rejected",
};

const getPhotoPath = (photo) =>
  typeof photo === "string"
    ? photo
    : photo?.url || photo?.path || photo?.imageUrl || "";

const firstPhotoPath = (...photos) =>
  photos.map(getPhotoPath).find(Boolean) || "";

const MapStaffAssignment = ({
  complaint,
  staffOptions,
  staffLoading,
  staffLoadError,
  assignmentSavingKey,
  onAssignStaff,
  translate,
}) => {
  const assignedStaffId = complaint.assignedStaffId ||
    staffOptions.find((staff) => staff.name === complaint.assignedStaff)?.id ||
    "";
  const hasAssignedStaff = Boolean(assignedStaffId || complaint.assignedStaff);
  const [isEditing, setIsEditing] = useState(!hasAssignedStaff);
  const [draftStaffId, setDraftStaffId] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saveSuccess, setSaveSuccess] = useState(false);
  const staffSelectRef = useRef(null);
  const isSaving = assignmentSavingKey === String(complaint.id);

  const startEditing = (event) => {
    event.stopPropagation();
    setDraftStaffId(assignedStaffId);
    setSaveError("");
    setIsEditing(true);
    const staffSelect = staffSelectRef.current;
    if (!staffSelect) return;
    staffSelect.disabled = false;
    staffSelect.focus();
    if (typeof staffSelect.showPicker === "function") {
      try {
        staffSelect.showPicker();
      } catch (error) {
        if (error?.name !== "NotAllowedError") throw error;
      }
    }
  };

  const saveAssignment = async (event) => {
    event.stopPropagation();
    setSaveError("");
    try {
      await onAssignStaff(complaint, draftStaffId);
      setIsEditing(false);
      setSaveSuccess(true);
    } catch (error) {
      setSaveError(error.message || translate("admin_dashboard.map_assignment_save_error"));
    }
  };

  return (
    <div className="map-staff-assignment">
      <label htmlFor={`map-staff-${complaint.id || complaint._id}`}>
        {translate("admin_dashboard.map_assign_staff_heading")}
      </label>
      <select
        ref={staffSelectRef}
        id={`map-staff-${complaint.id || complaint._id}`}
        value={isEditing ? draftStaffId : assignedStaffId}
        disabled={!isEditing || staffLoading || isSaving}
        onChange={(event) => setDraftStaffId(event.target.value)}
        onClick={(event) => event.stopPropagation()}
      >
        <option value="">Unassigned</option>
        {staffOptions.map((staff) => (
          <option key={staff.id} value={staff.id}>
            {staff.name}
          </option>
        ))}
      </select>
      {!isEditing && (hasAssignedStaff || saveSuccess) && (
        <div className="map-staff-assignment-actions map-staff-assignment-action-right">
          <button
            type="button"
            disabled={staffLoading || staffOptions.length === 0 || isSaving}
            onClick={startEditing}
          >
            {translate("admin_dashboard.map_reassign_staff")}
          </button>
        </div>
      )}
      {!staffLoading && staffOptions.length === 0 && (
        <small
          className="map-staff-options-feedback"
          role={staffLoadError ? "alert" : "status"}
        >
          {staffLoadError ||
            translate("admin_dashboard.map_no_staff_options")}
        </small>
      )}
      {isEditing && (
        <div className="map-staff-assignment-actions">
          <button
            type="button"
            disabled={staffLoading || staffOptions.length === 0 || isSaving}
            onClick={saveAssignment}
          >
            {isSaving
              ? translate("admin_dashboard.map_saving_assignment")
              : translate("admin_dashboard.map_save_assignment")}
          </button>
          {(hasAssignedStaff || saveSuccess) && (
            <button
              type="button"
              className="map-staff-assignment-cancel"
              disabled={isSaving}
              onClick={(event) => {
                event.stopPropagation();
                setIsEditing(false);
                setDraftStaffId("");
                setSaveError("");
              }}
            >
              {translate("admin_dashboard.map_cancel_assignment")}
            </button>
          )}
        </div>
      )}
      {saveSuccess && !isEditing && (
        <small
          className="map-staff-assignment-success"
          role="status"
          aria-label={translate("admin_dashboard.map_assignment_saved")}
        >
          <span aria-hidden="true">✓</span>
          {translate("admin_dashboard.map_assignment_saved")}
        </small>
      )}
      {saveError && (
        <small className="map-staff-assignment-error" role="alert">
          {saveError}
        </small>
      )}
    </div>
  );
};

const MapZoomScale = ({ onZoomChange }) => {
  const map = useMap();

  useEffect(() => {
    const updateZoom = () => onZoomChange(map.getZoom());
    updateZoom();
    map.on("zoomend", updateZoom);
    return () => map.off("zoomend", updateZoom);
  }, [map, onZoomChange]);

  return null;
};

const AdminMapComplaintOverlay = ({
  clientId,
  complaint,
  onClose,
  renderPopupActions,
  renderPopupFooterActions,
  translate,
  pinType,
  isStaffMap = false,
}) => {
  const map = useMap();
  const isMapFullscreen = document.fullscreenElement === map.getContainer();
  const [fallbackClientId] = useState(
    () => clientId || getHomeMapClientId()
  );

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };

    if (isMapFullscreen) document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      if (isMapFullscreen) document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [isMapFullscreen, onClose]);

  if (!complaint) return null;

  return createPortal(
    <div
      className={`home-map-complaint-overlay map-dashboard-complaint-overlay${isMapFullscreen ? " is-fullscreen" : ""}`}
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
        event.stopPropagation();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div
        className={`home-map-complaint-dialog map-dashboard-complaint-dialog${isStaffMap ? " staff-map-complaint-dialog" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={`${translate("home.mapComplaintLabel")} ${
          complaint.complaintNumber || ""
        }`}
      >
        <HomeComplaintPopup
          clientId={clientId || fallbackClientId}
          complaint={complaint}
          onClose={onClose}
          translate={translate}
          isMapFullscreen
          pinTypeOverride={pinType}
          renderPopupActions={renderPopupActions}
          renderPopupFooterActions={renderPopupFooterActions}
        />
      </div>
    </div>,
    map.getContainer()
  );
};

const AdminLeafletMapControls = ({
  translate,
  isSatellite,
  onToggleSatellite,
  isHeatmap,
  onToggleHeatmap,
  reportedRange,
  onReportedRangeChange,
  statusFilter,
  onStatusFilterChange,
  statusOptions,
  onResetFilters,
  complaints,
  showEmptyFilterMessage,
  isFullscreen,
  onFullscreenChange,
}) => {
  const map = useMap();
  const [isViewMenuOpen, setIsViewMenuOpen] = useState(false);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const viewMenuRef = useRef(null);
  const filterMenuRef = useRef(null);
  const hasActiveFilters = reportedRange !== "all" ||
    statusFilter !== "All";
  const pinIndicators = [
    { type: "all", label: "admin_dashboard.map_pin_all", status: "All" },
    { type: "open", label: "admin_dashboard.map_pin_new", status: "New" },
    { type: "assigned", label: "admin_dashboard.map_pin_assigned", status: "Assigned" },
    { type: "verification", label: "admin_dashboard.map_pin_verification", status: "Under Verification" },
    { type: "rework", label: "admin_dashboard.map_pin_rejected", status: "Rejected" },
    { type: "resolved", label: "admin_dashboard.map_pin_resolved", status: "Resolved" },
  ].filter((indicator) =>
    indicator.status === "All" || statusOptions.includes(indicator.status)
  );

  useEffect(() => {
    const closeMenus = (event) => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      if (
        event.type === "pointerdown" &&
        (viewMenuRef.current?.contains(event.target) ||
          filterMenuRef.current?.contains(event.target))
      ) {
        return;
      }
      setIsViewMenuOpen(false);
      setIsFilterMenuOpen(false);
    };

    document.addEventListener("pointerdown", closeMenus);
    document.addEventListener("keydown", closeMenus);
    return () => {
      document.removeEventListener("pointerdown", closeMenus);
      document.removeEventListener("keydown", closeMenus);
    };
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const fullscreen = document.fullscreenElement === map.getContainer();
      onFullscreenChange(fullscreen);
      window.setTimeout(() => map.invalidateSize(), 300);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, [map, onFullscreenChange]);

  const toggleFullscreen = async (event) => {
    event.stopPropagation();
    try {
      if (document.fullscreenElement === map.getContainer()) {
        await document.exitFullscreen();
      } else {
        await map.getContainer().requestFullscreen();
      }
    } catch (error) {
      console.error("Unable to toggle admin complaint map fullscreen:", error);
    }
  };

  return (
    <>
      <div className="leaflet-top leaflet-left home-leaflet-map-controls">
        <div className="leaflet-control">
          <div className="home-leaflet-view-menu" ref={viewMenuRef}>
            <button
              className="home-leaflet-map-type-button home-leaflet-view-menu-toggle"
              type="button"
              aria-expanded={isViewMenuOpen}
              aria-controls="admin-leaflet-view-menu-options"
              onClick={(event) => {
                event.stopPropagation();
                setIsViewMenuOpen((open) => !open);
              }}
            >
              {translate("home.mapViewMenu")}
              <span aria-hidden="true">{isViewMenuOpen ? "▴" : "▾"}</span>
            </button>
            {isViewMenuOpen && (
              <div
                className="home-leaflet-view-menu-options"
                id="admin-leaflet-view-menu-options"
                role="group"
                aria-label={translate("home.mapViewMenu")}
              >
                <button
                  className="home-leaflet-map-type-button"
                  type="button"
                  aria-pressed={isSatellite}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleSatellite();
                    setIsViewMenuOpen(false);
                  }}
                >
                  {translate(
                    isSatellite ? "home.mapRoadmapView" : "home.mapSatelliteView"
                  )}
                </button>
                <button
                  className={`home-leaflet-map-type-button home-leaflet-heatmap-button${isHeatmap ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={isHeatmap}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleHeatmap();
                    setIsViewMenuOpen(false);
                  }}
                >
                  {translate(
                    isHeatmap ? "home.mapMarkersView" : "home.mapHeatmapView"
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="leaflet-control">
          <div className="home-leaflet-view-menu" ref={filterMenuRef}>
            <button
              className={`home-leaflet-map-type-button home-leaflet-view-menu-toggle home-leaflet-filter-menu-toggle${hasActiveFilters ? " is-active" : ""}`}
              type="button"
              aria-expanded={isFilterMenuOpen}
              aria-controls="admin-leaflet-filter-menu-options"
              onClick={(event) => {
                event.stopPropagation();
                setIsFilterMenuOpen((open) => !open);
              }}
            >
              {translate("home.mapFilter")}
              <span aria-hidden="true">{isFilterMenuOpen ? "▴" : "▾"}</span>
            </button>
            {isFilterMenuOpen && (
              <div
                className="home-leaflet-view-menu-options home-leaflet-filter-menu-options"
                id="admin-leaflet-filter-menu-options"
                role="group"
                aria-label={translate("home.mapFilter")}
                onClick={(event) => event.stopPropagation()}
              >
                <label>
                  {translate("home.mapReportedOn")}
                  <select
                    value={reportedRange}
                    onChange={(event) =>
                      onReportedRangeChange(event.target.value)
                    }
                  >
                    <option value="all">{translate("home.mapAnyTime")}</option>
                    <option value="1day">{translate("home.map1Day")}</option>
                    <option value="7days">{translate("home.map7Days")}</option>
                    <option value="15days">{translate("home.map15Days")}</option>
                    <option value="1month">{translate("home.map1Month")}</option>
                    <option value="3months">{translate("home.map3Months")}</option>
                    <option value="6months">{translate("home.map6Months")}</option>
                  </select>
                </label>
                <label>
                  {translate("home.mapStatus")}
                  <select
                    value={statusFilter}
                    onChange={(event) =>
                      onStatusFilterChange(event.target.value)
                    }
                  >
                    <option value="All">
                      {translate("home.mapAllStatuses")}
                    </option>
                    {statusOptions.map((status) => (
                      <option key={status} value={status}>
                        {translate(statusOptionTranslationKeys[status] || status)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="home-leaflet-map-type-button"
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onResetFilters();
                  }}
                >
                  Reset filters
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="leaflet-top leaflet-right home-leaflet-map-controls admin-map-right-controls">
        <div className="leaflet-control">
          <button
            className="home-leaflet-fullscreen-button"
            type="button"
            aria-label={translate("home.mapViewFull")}
            aria-pressed={isFullscreen}
            onClick={toggleFullscreen}
          >
            {isFullscreen ? "×" : "⛶"}
          </button>
        </div>
        <div
          className="leaflet-control admin-map-pin-indicators"
          role="group"
          aria-label={translate("admin_dashboard.map_pin_legend_label")}
        >
          {pinIndicators.map((indicator) => (
            <button
              type="button"
              className={`admin-map-pin-indicator ${statusFilter === indicator.status ? "is-active" : ""}`}
              key={indicator.type}
              aria-pressed={statusFilter === indicator.status}
              onClick={(event) => {
                event.stopPropagation();
                onStatusFilterChange(indicator.status);
                setIsFilterMenuOpen(false);
              }}
            >
              <span
                className={`admin-map-pin-indicator-icon ${indicator.type}`}
                aria-hidden="true"
              />
              <span>{translate(indicator.label)}</span>
            </button>
          ))}
        </div>
      </div>
      {isHeatmap && (
        <div className="leaflet-bottom leaflet-left home-leaflet-heatmap-legend">
          <div>
            <span>{translate("home.mapDensityLow")}</span>
            <span className="home-leaflet-heatmap-gradient" aria-hidden="true" />
            <span>{translate("home.mapDensityHigh")}</span>
          </div>
        </div>
      )}
      {showEmptyFilterMessage && complaints.length === 0 && hasActiveFilters && (
        <div className="home-leaflet-empty-filter-results" role="status">
          {translate("home.mapNoFilteredComplaints")}
        </div>
      )}
    </>
  );
};

const MapBounds = ({ complaints, center, boundaryGeoJson, isFullscreen }) => {
  const map = useMap();
  const previousFullscreen = useRef(isFullscreen);
  const coordinatesKey = complaints.length
    ? [...new Set(complaints.map((complaint) =>
        `${Number(complaint.lat)},${Number(complaint.lng)}`
      ))]
        .sort()
        .join("|")
    : "";

  useEffect(() => {
    const fitMap = () => {
      map.invalidateSize();
      const shouldFitBoundary = isFullscreen;
      let bounds = null;

      if (boundaryGeoJson) {
        const boundaryBounds = geoJSON(boundaryGeoJson).getBounds();
        if (boundaryBounds.isValid()) bounds = boundaryBounds;
      }

      if ((!shouldFitBoundary || !bounds) && coordinatesKey) {
        const complaintBounds = latLngBounds(
          coordinatesKey.split("|").map((coordinate) =>
            coordinate.split(",").map(Number)
          )
        );
        if (bounds) bounds.extend(complaintBounds);
        else bounds = complaintBounds;
      }

      if (bounds?.isValid()) {
        map.fitBounds(bounds, {
          padding: shouldFitBoundary ? [16, 16] : [32, 32],
          ...(shouldFitBoundary ? {} : { maxZoom: 14 }),
        });
      } else {
        map.setView([center.lat, center.lng], 12);
      }
    };

    const fullscreenChanged = previousFullscreen.current !== isFullscreen;
    previousFullscreen.current = isFullscreen;
    if (fullscreenChanged) {
      const timeout = window.setTimeout(fitMap, 300);
      return () => window.clearTimeout(timeout);
    }

    fitMap();
  }, [boundaryGeoJson, center.lat, center.lng, coordinatesKey, isFullscreen, map]);

  return null;
};

const MapScrollWheelMode = ({ isFullscreen }) => {
  const map = useMap();

  useEffect(() => {
    if (isFullscreen) map.scrollWheelZoom.enable();
    else map.scrollWheelZoom.disable();
  }, [isFullscreen, map]);

  return null;
};

const MapFocusComplaint = ({ complaints, focusComplaintId, onFocus }) => {
  const map = useMap();
  const focusedComplaintIdRef = useRef("");

  useEffect(() => {
    if (!focusComplaintId) {
      focusedComplaintIdRef.current = "";
      return;
    }

    const complaint = complaints.find((item) =>
      [item.id, item._id, item.complaintNumber].some(
        (id) => id && String(id) === String(focusComplaintId)
      )
    );
    if (!complaint) return;

    const complaintId = String(complaint.id || complaint._id || "");
    const latitude = Number(complaint.lat ?? complaint.coordinates?.latitude);
    const longitude = Number(complaint.lng ?? complaint.coordinates?.longitude);
    if (
      !complaintId ||
      focusedComplaintIdRef.current === complaintId ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      return;
    }

    focusedComplaintIdRef.current = complaintId;
    map.flyTo([latitude, longitude], Math.max(map.getZoom(), 16), {
      duration: 0.75,
    });
    onFocus(complaintId);
  }, [complaints, focusComplaintId, map, onFocus]);

  return null;
};

const toRadians = (degrees) => degrees * (Math.PI / 180);

const getDistanceMeters = (from, to) => {
  const latitudeDifference = toRadians(to.lat - from.lat);
  const longitudeDifference = toRadians(to.lng - from.lng);
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(longitudeDifference / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
};

const getStaffRoadRoute = async (start, destination, signal) => {
  const coordinates = `${start.lng},${start.lat};${destination.lng},${destination.lat}`;
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`,
    { signal }
  );
  if (!response.ok) {
    throw new Error(`Road routing service returned ${response.status}`);
  }

  const result = await response.json();
  const route = result.routes?.[0];
  const roadCoordinates = route?.geometry?.coordinates;
  if (
    result.code !== "Ok" ||
    !Array.isArray(roadCoordinates) ||
    roadCoordinates.length < 2 ||
    !Number.isFinite(route?.distance) ||
    route.distance < 0
  ) {
    throw new Error("Road routing service returned no usable route");
  }

  const positions = roadCoordinates.map(([longitude, latitude]) => {
    if (
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      Math.abs(longitude) > 180 ||
      Math.abs(latitude) > 90
    ) {
      throw new Error("Road routing service returned invalid coordinates");
    }
    return [latitude, longitude];
  });

  return { positions, distanceMeters: route.distance };
};

const getBearingDegrees = (from, to) => {
  const startLatitude = toRadians(from.lat);
  const destinationLatitude = toRadians(to.lat);
  const longitudeDifference = toRadians(to.lng - from.lng);
  return (Math.atan2(
    Math.sin(longitudeDifference) * Math.cos(destinationLatitude),
    Math.cos(startLatitude) * Math.sin(destinationLatitude) -
      Math.sin(startLatitude) *
        Math.cos(destinationLatitude) *
        Math.cos(longitudeDifference)
  ) * (180 / Math.PI) + 360) % 360;
};

const getNextRoadBearing = (route) => {
  const positions = route.positions || [];
  if (positions.length < 2) {
    return getBearingDegrees(route.start, route.destination);
  }

  let closestIndex = 0;
  let closestDistance = Infinity;
  positions.forEach(([latitude, longitude], index) => {
    const distance = getDistanceMeters(route.start, {
      lat: latitude,
      lng: longitude,
    });
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  });

  const fromIndex = Math.min(closestIndex, positions.length - 2);
  return getBearingDegrees(
    { lat: positions[fromIndex][0], lng: positions[fromIndex][1] },
    { lat: positions[fromIndex + 1][0], lng: positions[fromIndex + 1][1] }
  );
};

const getDirectionInstruction = (route) => {
  if ((route.distanceMeters ?? getDistanceMeters(route.start, route.destination)) <= 25) {
    return "arrived";
  }
  if (!Number.isFinite(route.heading)) return "head";
  const difference =
    (getNextRoadBearing(route) - route.heading + 540) %
      360 -
    180;
  if (Math.abs(difference) <= 25) return "straight";
  return difference > 0 ? "right" : "left";
};

const StaffMapDirectionsControl = ({ route, onEndDirections, translate }) => {
  const map = useMap();
  const [controlContainers, setControlContainers] = useState(null);

  useEffect(() => {
    const directionsControl = leafletControl({ position: "bottomleft" });
    directionsControl.onAdd = () => {
      const container = document.createElement("div");
      container.className = "leaflet-control sd-map-directions-control";
      DomEvent.disableClickPropagation(container);
      DomEvent.disableScrollPropagation(container);
      return container;
    };
    const navigationControl = leafletControl({ position: "bottomright" });
    navigationControl.onAdd = () => {
      const container = document.createElement("div");
      container.className = "leaflet-control sd-map-navigation-control";
      DomEvent.disableClickPropagation(container);
      DomEvent.disableScrollPropagation(container);
      return container;
    };
    directionsControl.addTo(map);
    navigationControl.addTo(map);
    setControlContainers({
      directions: directionsControl.getContainer(),
      navigation: navigationControl.getContainer(),
    });

    return () => {
      directionsControl.remove();
      navigationControl.remove();
    };
  }, [map]);

  if (!route || !controlContainers) return null;

  const instruction = getDirectionInstruction(route);
  const distanceText = Number.isFinite(route.distanceMeters)
    ? route.distanceMeters < 1000
      ? translate("staff_dashboard.map_distance_meters", {
          distance: Math.round(route.distanceMeters),
        })
      : translate("staff_dashboard.map_distance_kilometers", {
          distance: (route.distanceMeters / 1000).toFixed(1),
        })
    : route.isRouting
      ? translate("staff_dashboard.map_road_route_loading")
      : "";
  const heading = route.heading;
  const hasHeading = Number.isFinite(heading);
  const compassHeading = hasHeading ? ((heading % 360) + 360) % 360 : 0;
  const latitude = Number(route.start?.lat);
  const longitude = Number(route.start?.lng);
  const canRecenter = Number.isFinite(latitude) && Number.isFinite(longitude);
  const compassDescription = hasHeading
    ? translate("staff_dashboard.map_compass_heading", {
        degrees: Math.round(compassHeading),
      })
    : translate("staff_dashboard.map_compass_heading_unavailable");

  return (
    <>
      {createPortal(
        <section
          className="sd-map-directions-panel"
          aria-label={translate("staff_dashboard.map_live_directions")}
          aria-live="polite"
        >
          <header className="sd-map-directions-panel-header">
            <strong>{translate("staff_dashboard.map_live_directions")}</strong>
            <button
              type="button"
              aria-label={translate("staff_dashboard.map_end_directions")}
              title={translate("staff_dashboard.map_end_directions")}
              onClick={onEndDirections}
            >
              ×
            </button>
          </header>
          <div className="sd-map-directions-instruction">
            <span className={`sd-map-directions-turn is-${instruction}`} aria-hidden="true">
              <svg viewBox="0 0 24 24">
                {instruction === "left" ? (
                  <path d="M15 5 8 12l7 7M8 12h12" />
                ) : instruction === "right" ? (
                  <path d="m9 5 7 7-7 7m7-7H4" />
                ) : instruction === "arrived" ? (
                  <path d="m5 12 4 4L19 6" />
                ) : (
                  <path d="M12 20V4m0 0-6 6m6-6 6 6" />
                )}
              </svg>
            </span>
            <div>
              <strong>
                {translate(`staff_dashboard.map_instruction_${instruction}`)}
              </strong>
              <span>{distanceText}</span>
            </div>
          </div>
          {route.locationError && (
            <p className="sd-map-directions-location-error" role="status">
              {route.locationError}
            </p>
          )}
          <p className="sd-map-directions-disclaimer">
            {translate("staff_dashboard.map_road_route_notice")}
          </p>
        </section>,
        controlContainers.directions
      )}
      {createPortal(
        <div className="sd-map-navigation-stack">
          <div
            className={`sd-map-compass${hasHeading ? "" : " is-unavailable"}`}
            role="img"
            aria-label={`${translate("staff_dashboard.map_compass")}: ${compassDescription}`}
            title={`${translate("staff_dashboard.map_compass")}: ${compassDescription}`}
          >
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <text x="24" y="9" textAnchor="middle">N</text>
              <circle cx="24" cy="27" r="17" />
              <g transform={`rotate(${compassHeading} 24 27)`}>
                <path className="sd-map-compass-needle-north" d="M24 12 29 30 24 27 19 30Z" />
                <path className="sd-map-compass-needle-south" d="m24 42-5-18 5 3 5-3Z" />
              </g>
              <circle className="sd-map-compass-center" cx="24" cy="27" r="2" />
            </svg>
          </div>
          <button
            className="sd-map-recenter-button"
            type="button"
            aria-label={translate("staff_dashboard.map_recenter_location")}
            title={translate("staff_dashboard.map_recenter_location")}
            disabled={!canRecenter}
            onClick={() => map.panTo([latitude, longitude], { animate: true })}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="7" />
              <circle cx="12" cy="12" r="2" />
              <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
            </svg>
          </button>
        </div>,
        controlContainers.navigation
      )}
    </>
  );
};

const getMainRouteTurnPoints = (positions) => {
  const cumulativeDistances = [0];
  for (let index = 1; index < positions.length; index += 1) {
    const previous = positions[index - 1];
    const current = positions[index];
    cumulativeDistances.push(
      cumulativeDistances[index - 1] +
        getDistanceMeters(
          { lat: previous[0], lng: previous[1] },
          { lat: current[0], lng: current[1] }
        )
    );
  }

  const totalDistance = cumulativeDistances[cumulativeDistances.length - 1];
  const turnPoints = [];
  let lastTurnDistance = 0;
  for (let index = 1; index < positions.length - 1; index += 1) {
    let previousIndex = index - 1;
    while (
      previousIndex > 0 &&
      cumulativeDistances[index] - cumulativeDistances[previousIndex] < 25
    ) {
      previousIndex -= 1;
    }

    let nextIndex = index + 1;
    while (
      nextIndex < positions.length - 1 &&
      cumulativeDistances[nextIndex] - cumulativeDistances[index] < 25
    ) {
      nextIndex += 1;
    }

    const incomingBearing = getBearingDegrees(
      { lat: positions[previousIndex][0], lng: positions[previousIndex][1] },
      { lat: positions[index][0], lng: positions[index][1] }
    );
    const outgoingBearing = getBearingDegrees(
      { lat: positions[index][0], lng: positions[index][1] },
      { lat: positions[nextIndex][0], lng: positions[nextIndex][1] }
    );
    const turnAngle = Math.abs(
      ((outgoingBearing - incomingBearing + 540) % 360) - 180
    );
    const distanceAlongRoute = cumulativeDistances[index];
    if (
      turnAngle < 30 ||
      distanceAlongRoute - lastTurnDistance < 90 ||
      totalDistance - distanceAlongRoute < 40
    ) {
      continue;
    }

    turnPoints.push({
      position: positions[index],
      bearing: outgoingBearing,
    });
    lastTurnDistance = distanceAlongRoute;
  }

  return turnPoints;
};

const StaffMapPointLocationMarker = ({ position, icon, title, translate }) => {
  const [lookup, setLookup] = useState({
    key: "",
    status: "idle",
    label: "",
    postcode: "",
  });
  const lookupControllerRef = useRef(null);
  const lookupKey = `${position[0]}:${position[1]}`;
  const currentLookup = lookup.key === lookupKey
    ? lookup
    : { status: "idle", label: "", postcode: "" };
  const coordinatesLabel = `${position[0].toFixed(5)}, ${position[1].toFixed(5)}`;

  useEffect(() => () => {
    lookupControllerRef.current?.abort();
    lookupControllerRef.current = null;
  }, [lookupKey]);

  const handlePopupOpen = () => {
    if (["loading", "ready", "empty"].includes(currentLookup.status)) return;

    const controller = new AbortController();
    lookupControllerRef.current = controller;
    setLookup({
      key: lookupKey,
      status: "loading",
      label: "",
      postcode: "",
    });
    const timeoutId = window.setTimeout(() => controller.abort(), 8000);
    fetch(
      `${PHOTON_API_URL}/reverse?lat=${encodeURIComponent(position[0])}&lon=${encodeURIComponent(position[1])}&lang=en`,
      { signal: controller.signal }
    )
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Route point lookup failed (${response.status})`);
        }
        return response.json();
      })
      .then((result) => {
        if (lookupControllerRef.current !== controller) return;
        const properties = result?.features?.[0]?.properties;
        const label = getPhotonFeatureLabel(properties);
        const postcodeValue = properties?.postcode;
        const postcode = typeof postcodeValue === "string" ||
          typeof postcodeValue === "number"
          ? String(postcodeValue).trim()
          : "";
        setLookup({
          key: lookupKey,
          status: label ? "ready" : "empty",
          label,
          postcode,
        });
      })
      .catch((error) => {
        if (lookupControllerRef.current !== controller) return;
        if (error.name !== "AbortError") {
          console.error("Unable to look up route point landmark:", error);
        }
        setLookup({
          key: lookupKey,
          status: "error",
          label: "",
          postcode: "",
        });
      })
      .finally(() => window.clearTimeout(timeoutId));
  };

  const lookupMessage = currentLookup.status === "loading"
    ? translate("staff_dashboard.map_route_point_lookup_loading")
    : currentLookup.status === "ready"
      ? currentLookup.label
      : currentLookup.status === "empty"
        ? translate("staff_dashboard.map_route_point_lookup_empty")
        : currentLookup.status === "error"
          ? translate("staff_dashboard.map_route_point_lookup_error")
          : translate("staff_dashboard.map_route_point_lookup_loading");

  return (
    <Marker
      position={position}
      icon={icon}
      title={title}
      eventHandlers={{ click: handlePopupOpen }}
    >
      <Popup autoPan={false} maxWidth={260} minWidth={190}>
        <div className="sd-map-route-point-popup">
          <strong>{translate("staff_dashboard.map_route_point_location")}</strong>
          <span>{coordinatesLabel}</span>
          {currentLookup.postcode && (
            <>
              <strong>{translate("staff_dashboard.map_route_point_postcode")}</strong>
              <span>{currentLookup.postcode}</span>
            </>
          )}
          <strong>{translate("staff_dashboard.map_route_point_landmark")}</strong>
          <span role={currentLookup.status === "loading" ? "status" : undefined}>
            {lookupMessage}
          </span>
        </div>
      </Popup>
    </Marker>
  );
};

const StaffMapRouteTurnArrows = ({ positions, title, translate }) => {
  const turnMarkers = useMemo(
    () => getMainRouteTurnPoints(positions).map((turn, index) => ({
      ...turn,
      key: `${index}-${turn.position[0]}-${turn.position[1]}`,
      icon: divIcon({
        className: "",
        html: `<span class="sd-map-directions-turn-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" style="--direction-angle:${turn.bearing}deg"><path d="M12 2 21 22 12 17 3 22 12 2Z" /></svg></span>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      }),
    })),
    [positions]
  );

  return turnMarkers.map((turn) => (
    <StaffMapPointLocationMarker
      key={turn.key}
      position={turn.position}
      icon={turn.icon}
      title={title}
      translate={translate}
    />
  ));
};

const StaffMapMovingRouteArrow = ({ positions, title }) => {
  const markerRef = useRef(null);
  const segmentDistances = useMemo(() => {
    const distances = [0];
    for (let index = 1; index < positions.length; index += 1) {
      const previous = positions[index - 1];
      const current = positions[index];
      distances.push(
        distances[index - 1] +
          getDistanceMeters(
            { lat: previous[0], lng: previous[1] },
            { lat: current[0], lng: current[1] }
          )
      );
    }
    return distances;
  }, [positions]);
  const totalDistance = segmentDistances[segmentDistances.length - 1] || 0;
  const icon = useMemo(() => divIcon({
    className: "",
    html: '<span class="sd-map-directions-moving-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2 21 22 12 17 3 22 12 2Z" /></svg></span>',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  }), []);

  useEffect(() => {
    if (totalDistance <= 0) return undefined;
    let animationFrame;
    let animationStartedAt;
    const duration = 18000;
    const animate = (timestamp) => {
      if (animationStartedAt === undefined) animationStartedAt = timestamp;
      const progress = ((timestamp - animationStartedAt) % duration) / duration;
      const distance = progress * totalDistance;
      let segmentIndex = segmentDistances.findIndex(
        (segmentDistance, index) =>
          index > 0 && segmentDistance >= distance
      ) - 1;
      if (segmentIndex < 0) segmentIndex = segmentDistances.length - 2;

      const segmentLength =
        segmentDistances[segmentIndex + 1] - segmentDistances[segmentIndex];
      const segmentProgress = segmentLength > 0
        ? (distance - segmentDistances[segmentIndex]) / segmentLength
        : 0;
      const from = positions[segmentIndex];
      const to = positions[segmentIndex + 1];
      const latitude = from[0] + (to[0] - from[0]) * segmentProgress;
      const longitude = from[1] + (to[1] - from[1]) * segmentProgress;
      const bearing = getBearingDegrees(
        { lat: from[0], lng: from[1] },
        { lat: to[0], lng: to[1] }
      );

      markerRef.current?.setLatLng([latitude, longitude]);
      markerRef.current
        ?.getElement()
        ?.querySelector(".sd-map-directions-moving-arrow svg")
        ?.style.setProperty("--direction-angle", `${bearing}deg`);
      animationFrame = window.requestAnimationFrame(animate);
    };

    animationFrame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [positions, segmentDistances, totalDistance]);

  return (
    <Marker
      ref={markerRef}
      position={positions[0]}
      icon={icon}
      title={title}
      interactive={false}
    />
  );
};

const StaffMapDirections = ({ route, onEndDirections, translate }) => {
  if (!route) return null;

  const start = [route.start.lat, route.start.lng];
  const hasRoadRoute = route.positions?.length > 1;
  const startBearing = Number.isFinite(route.heading)
    ? route.heading
    : getNextRoadBearing(route);
  const startIcon = divIcon({
    className: "",
    html: `<span class="sd-map-directions-origin" aria-hidden="true"><svg class="sd-map-directions-origin-pin" viewBox="0 0 32 42"><defs><linearGradient id="sdMapLivePinGradient" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#fb923c" /><stop offset="48%" stop-color="#c2410c" /><stop offset="100%" stop-color="#7c2d12" /></linearGradient></defs><path fill="url(#sdMapLivePinGradient)" d="M16 1.5C8.3 1.5 2 7.8 2 15.5c0 10.1 14 25 14 25s14-14.9 14-25C30 7.8 23.7 1.5 16 1.5Z" /><path d="M8 19c-.4-5.8 2.5-10.2 7.2-11.7" fill="none" stroke="#fed7aa" stroke-linecap="round" stroke-width="1.6" opacity=".8" /><circle cx="16" cy="15.5" r="8.5" /></svg><svg class="sd-map-directions-origin-arrow" viewBox="0 0 24 24" style="--direction-angle:${startBearing}deg"><path d="M12 2 21 22 12 17 3 22 12 2Z" /></svg></span>`,
    iconSize: [42, 56],
    iconAnchor: [21, 55],
  });

  return (
    <>
      {hasRoadRoute && (
        <>
          <Polyline
            positions={route.positions}
            pathOptions={{
              color: "#06182d",
              weight: 9,
              opacity: 0.78,
              dashArray: "10 8",
              className: "sd-map-directions-route-shadow",
            }}
          />
          <Polyline
            positions={route.positions}
            pathOptions={{
              color: "#123d70",
              weight: 5,
              opacity: 1,
              dashArray: "10 8",
              className: "sd-map-directions-route-line",
            }}
          />
          <StaffMapRouteTurnArrows
            positions={route.positions}
            title={translate("staff_dashboard.map_directions_to_complaint")}
            translate={translate}
          />
        </>
      )}
      <StaffMapPointLocationMarker
        position={start}
        icon={startIcon}
        title={translate("staff_dashboard.map_directions_origin")}
        translate={translate}
      />
      {hasRoadRoute && (
        <StaffMapMovingRouteArrow
          positions={route.positions}
          title={translate("staff_dashboard.map_directions_to_complaint")}
        />
      )}
      <StaffMapDirectionsControl
        route={route}
        onEndDirections={onEndDirections}
        translate={translate}
      />
    </>
  );
};

const AdminComplaintsMap = ({
  complaints,
  center,
  boundaryGeoJson = null,
  mapClassName = "ad-complaints-map",
  detailedHomePopups = false,
  mapClientId = null,
  translate = (key) => key,
  reportedRange,
  onReportedRangeChange,
  mapStatusFilter,
  onMapStatusFilterChange,
  statusOptions,
  onResetFilters,
  staffOptions = [],
  staffLoadError = "",
  onAssignStaff,
  assignmentSavingKey = "",
  staffLoading = false,
  onGeneratePdf,
  onShareMarathiPdf,
  pdfGeneratingId = "",
  onVerifyComplaint,
  renderPopupActions,
  focusComplaintId = "",
  onComplaintFocused,
  showEmptyFilterMessage = true,
}) => {
  const [isSatellite, setIsSatellite] = useState(false);
  const [isHeatmap, setIsHeatmap] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeComplaintId, setActiveComplaintId] = useState(null);
  const [highlightedComplaintId, setHighlightedComplaintId] = useState(null);
  const [directionsRoute, setDirectionsRoute] = useState(null);
  const [directionsLoadingId, setDirectionsLoadingId] = useState("");
  const [directionsError, setDirectionsError] = useState(null);
  const mapRef = useRef(null);
  const directionsRequestIdRef = useRef(0);
  const directionsWatchIdRef = useRef(null);
  const previousGpsPositionRef = useRef(null);
  const directionsRouteRef = useRef(null);
  const roadRouteRequestRef = useRef(null);
  const lastRoadRouteRequestRef = useRef(null);
  const highlightedPinTimeoutRef = useRef(null);
  const [zoom, setZoom] = useState(12);
  const [imagePreview, setImagePreview] = useState(null);
  const imagePreviewCloseButtonRef = useRef(null);
  const isFullscreenRef = useRef(false);
  const markerScale = getComplaintMapMarkerScale(zoom);
  const hasActiveDetailedOverlay = detailedHomePopups && Boolean(activeComplaintId);

  useEffect(() => {
    const mapContainer = mapRef.current?.getContainer();
    if (!mapContainer) return undefined;

    mapContainer.classList.toggle(
      "has-active-complaint-overlay",
      hasActiveDetailedOverlay
    );
    return () => mapContainer.classList.remove("has-active-complaint-overlay");
  }, [hasActiveDetailedOverlay]);

  useEffect(() => () => {
    if (highlightedPinTimeoutRef.current !== null) {
      window.clearTimeout(highlightedPinTimeoutRef.current);
    }
    roadRouteRequestRef.current?.abort();
    if (
      directionsWatchIdRef.current !== null &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(directionsWatchIdRef.current);
    }
  }, []);

  const stopDirectionsWatch = useCallback(() => {
    if (
      directionsWatchIdRef.current !== null &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(directionsWatchIdRef.current);
    }
    directionsWatchIdRef.current = null;
    previousGpsPositionRef.current = null;
  }, []);

  const clearDirections = useCallback(() => {
    directionsRequestIdRef.current += 1;
    stopDirectionsWatch();
    roadRouteRequestRef.current?.abort();
    roadRouteRequestRef.current = null;
    lastRoadRouteRequestRef.current = null;
    directionsRouteRef.current = null;
    setDirectionsRoute(null);
    setDirectionsLoadingId("");
    setDirectionsError(null);
  }, [stopDirectionsWatch]);

  const handleSelectComplaint = useCallback((complaintId) => {
    clearDirections();
    if (highlightedPinTimeoutRef.current !== null) {
      window.clearTimeout(highlightedPinTimeoutRef.current);
      highlightedPinTimeoutRef.current = null;
    }
    setHighlightedComplaintId(null);
    setActiveComplaintId(complaintId);
  }, [clearDirections]);

  const handleMapFocus = useCallback((complaintId) => {
    handleSelectComplaint(complaintId);
    onComplaintFocused?.(complaintId);
  }, [handleSelectComplaint, onComplaintFocused]);

  const handleCloseComplaint = useCallback(() => {
    clearDirections();
    const complaintId = String(activeComplaintId || "");
    if (highlightedPinTimeoutRef.current !== null) {
      window.clearTimeout(highlightedPinTimeoutRef.current);
    }
    setHighlightedComplaintId(complaintId);
    highlightedPinTimeoutRef.current = window.setTimeout(() => {
      setHighlightedComplaintId((currentId) =>
        currentId === complaintId ? null : currentId
      );
      highlightedPinTimeoutRef.current = null;
    }, 2800);
    setActiveComplaintId((currentId) =>
      currentId === complaintId ? null : currentId
    );
  }, [activeComplaintId, clearDirections]);
  const handleShowDirections = useCallback((complaint) => {
    const complaintId = String(complaint.id || complaint._id || "");
    const latitudeValue = complaint.lat ?? complaint.coordinates?.latitude;
    const longitudeValue = complaint.lng ?? complaint.coordinates?.longitude;
    const latitude = Number(latitudeValue);
    const longitude = Number(longitudeValue);
    if (
      !complaintId ||
      latitudeValue === null ||
      latitudeValue === undefined ||
      latitudeValue === "" ||
      longitudeValue === null ||
      longitudeValue === undefined ||
      longitudeValue === "" ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      setDirectionsError({
        complaintId,
        message: translate("staff_dashboard.map_directions_location_unavailable"),
      });
      return;
    }

    if (!navigator.geolocation) {
      setDirectionsError({
        complaintId,
        message: translate("staff_dashboard.map_directions_geolocation_unavailable"),
      });
      return;
    }

    stopDirectionsWatch();
    roadRouteRequestRef.current?.abort();
    roadRouteRequestRef.current = null;
    lastRoadRouteRequestRef.current = null;
    directionsRouteRef.current = null;
    const requestId = directionsRequestIdRef.current + 1;
    directionsRequestIdRef.current = requestId;
    setDirectionsError(null);
    setDirectionsLoadingId(complaintId);
    const handlePosition = ({ coords }) => {
      if (directionsRequestIdRef.current !== requestId) return;
      const currentPosition = { lat: coords.latitude, lng: coords.longitude };
      const previousPosition = previousGpsPositionRef.current;
      const movedMeters = previousPosition
        ? getDistanceMeters(previousPosition, currentPosition)
        : 0;
      const gpsHeading = Number.isFinite(coords.heading) && coords.heading >= 0
        ? coords.heading
        : null;
      const movementHeading =
        previousPosition && movedMeters >= 5
          ? getBearingDegrees(previousPosition, currentPosition)
          : null;
      previousGpsPositionRef.current = currentPosition;

      const currentRoute =
        directionsRouteRef.current?.complaintId === complaintId
          ? directionsRouteRef.current
          : null;
      const lastRouteRequest = lastRoadRouteRequestRef.current;
      const shouldRequestRoadRoute =
        !lastRouteRequest ||
        (getDistanceMeters(lastRouteRequest.position, currentPosition) >= 50 &&
          Date.now() - lastRouteRequest.requestedAt >= 15000);
      const nextRoute = {
        complaintId,
        start: currentPosition,
        destination: { lat: latitude, lng: longitude },
        heading:
          gpsHeading ??
          movementHeading ??
          (currentRoute?.complaintId === complaintId
            ? currentRoute.heading
            : null),
        positions: currentRoute?.positions || [],
        distanceMeters: currentRoute?.distanceMeters,
        isRouting: shouldRequestRoadRoute || Boolean(currentRoute?.isRouting),
        locationError: shouldRequestRoadRoute
          ? ""
          : currentRoute?.locationError || "",
      };
      directionsRouteRef.current = nextRoute;
      setDirectionsRoute(nextRoute);
      setActiveComplaintId(null);
      setDirectionsLoadingId("");

      if (shouldRequestRoadRoute) {
        roadRouteRequestRef.current?.abort();
        const controller = new AbortController();
        roadRouteRequestRef.current = controller;
        lastRoadRouteRequestRef.current = {
          position: currentPosition,
          requestedAt: Date.now(),
        };
        const routeTimeoutId = window.setTimeout(() => controller.abort(), 15000);
        getStaffRoadRoute(
          currentPosition,
          nextRoute.destination,
          controller.signal
        ).then(({ positions, distanceMeters }) => {
          if (
            directionsRequestIdRef.current !== requestId ||
            roadRouteRequestRef.current !== controller
          ) {
            return;
          }
          const activeRoute = directionsRouteRef.current;
          if (activeRoute?.complaintId !== complaintId) return;
          const routed = {
            ...activeRoute,
            positions,
            distanceMeters,
            isRouting: false,
            locationError: "",
          };
          directionsRouteRef.current = routed;
          setDirectionsRoute(routed);
        }).catch((error) => {
          if (
            directionsRequestIdRef.current !== requestId ||
            roadRouteRequestRef.current !== controller
          ) {
            return;
          }
          if (error.name === "AbortError" && !controller.signal.aborted) return;
          console.error("Unable to calculate staff road directions:", error);
          const activeRoute = directionsRouteRef.current;
          if (activeRoute?.complaintId !== complaintId) return;
          const failedRoute = {
            ...activeRoute,
            positions: [],
            distanceMeters: undefined,
            isRouting: false,
            locationError: translate("staff_dashboard.map_road_route_failed"),
          };
          directionsRouteRef.current = failedRoute;
          setDirectionsRoute(failedRoute);
        }).finally(() => {
          window.clearTimeout(routeTimeoutId);
        });
      }
    };
    const handleLocationError = (error) => {
      if (directionsRequestIdRef.current !== requestId) return;
      stopDirectionsWatch();
      const messageKey = error.code === 1
        ? "staff_dashboard.map_directions_permission_denied"
        : error.code === 3
          ? "staff_dashboard.map_directions_timeout"
          : "staff_dashboard.map_directions_failed";
      const message = translate(messageKey);
      setDirectionsError({ complaintId, message });
      if (directionsRouteRef.current?.complaintId === complaintId) {
        const updatedRoute = {
          ...directionsRouteRef.current,
          locationError: message,
        };
        directionsRouteRef.current = updatedRoute;
        setDirectionsRoute(updatedRoute);
      }
      setDirectionsLoadingId("");
    };

    directionsWatchIdRef.current = navigator.geolocation.watchPosition(
      handlePosition,
      handleLocationError,
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  }, [stopDirectionsWatch, translate]);

  const handleFullscreenChange = useCallback((fullscreen) => {
    isFullscreenRef.current = fullscreen;
    setIsFullscreen(fullscreen);
  }, []);
  const markersByLocation = complaints.reduce((groups, complaint) => {
    const key = `${Number(complaint.lat)},${Number(complaint.lng)}`;
    groups.set(key, [...(groups.get(key) || []), complaint.id || complaint._id]);
    return groups;
  }, new Map());

  useEffect(() => {
    if (!imagePreview) return undefined;
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setImagePreview(null);
    };
    document.addEventListener("keydown", closeOnEscape);
    imagePreviewCloseButtonRef.current?.focus();
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [imagePreview]);

  return (
    <MapContainer
      ref={mapRef}
      className={mapClassName}
      center={center}
      zoom={12}
      zoomSnap={0.05}
      zoomControl={false}
      scrollWheelZoom={false}
      touchZoom
    >
      <MapZoomScale onZoomChange={setZoom} />
      <MapScrollWheelMode isFullscreen={isFullscreen} />
      {!isFullscreen && <ZoomControl position="bottomleft" />}
      {isSatellite ? (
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
      <MapBounds
        complaints={complaints}
        center={center}
        boundaryGeoJson={boundaryGeoJson}
        isFullscreen={isFullscreen}
      />
      {detailedHomePopups && renderPopupActions && (
        <StaffMapDirections
          route={directionsRoute}
          onEndDirections={clearDirections}
          translate={translate}
        />
      )}
      <MapFocusComplaint
        complaints={complaints}
        focusComplaintId={focusComplaintId}
        onFocus={handleMapFocus}
      />
      {isHeatmap && <HeatMapLayer complaints={complaints} />}
      {boundaryGeoJson && (
        <GeoJSON
          data={boundaryGeoJson}
          style={{
            color: "#d21919",
            weight: 3,
            opacity: 1,
            fillOpacity: 0,
          }}
          interactive={false}
        />
      )}
      {!isHeatmap && complaints.map((complaint) => {
        const position = {
          lat: Number(complaint.lat),
          lng: Number(complaint.lng),
        };
        const sameLocationIds = markersByLocation.get(
          `${position.lat},${position.lng}`
        );
        const sameLocationIndex = sameLocationIds.indexOf(
          complaint.id || complaint._id
        );
        const markerPosition =
          sameLocationIds.length > 1
            ? {
                lat: position.lat + (sameLocationIndex - (sameLocationIds.length - 1) / 2) * 0.00018,
                lng: position.lng,
              }
            : position;
        const location = typeof complaint.location === "string"
          ? complaint.location
          : complaint.location?.address || complaint.location?.name || "";
        const photosRecord =
          complaint.photos && typeof complaint.photos === "object"
            ? complaint.photos
            : {};
        const photoSources = [
          ...(Array.isArray(complaint.images) ? complaint.images : []),
          ...(Array.isArray(complaint.citizenPhotos) ? complaint.citizenPhotos : []),
          ...(Array.isArray(photosRecord)
            ? photosRecord
            : Object.values(photosRecord)),
        ];
        const images = [...new Set(photoSources
          .map(getPhotoPath)
          .filter(Boolean))];
        const pinType = isComplaintReworkRequested(complaint)
          ? "rework"
          : isComplaintAwaitingVerification(complaint)
            ? "verification"
            : getComplaintMapPinType(complaint);
        const beforePhoto = detailedHomePopups && pinType === "open"
          ? firstPhotoPath(
              images[0],
              complaint.beforePhoto,
              photosRecord.before,
              complaint.sitePhoto,
              complaint.inspection?.sitePhoto
            )
          : firstPhotoPath(
              complaint.inspection?.sitePhoto,
              complaint.sitePhoto,
              complaint.beforePhoto,
              photosRecord.site,
              photosRecord.before,
              images[0]
            );
        const completionPhotos = Array.isArray(complaint.inspection?.completionPhotos)
          ? complaint.inspection.completionPhotos.map(getPhotoPath).filter(Boolean)
          : [];
        const afterPhotos = [...new Set([
          ...completionPhotos,
          firstPhotoPath(
            complaint.inspection?.completionPhoto,
            complaint.completionPhoto,
            complaint.afterPhoto,
            photosRecord.after
          ),
        ].filter(Boolean))];
        const afterPhoto = afterPhotos[0] || "";
        const isResolved = pinType === "resolved";
        const popupPhotos = detailedHomePopups
          ? pinType === "open"
            ? beforePhoto
              ? [{ label: translate("home.mapBeforePhoto"), url: beforePhoto }]
              : []
            : [
                ...(!isResolved && beforePhoto
                  ? [{ label: translate("home.mapBeforePhoto"), url: beforePhoto }]
                  : []),
                ...(!isResolved
                  ? afterPhotos.map((url) => ({
                      label: translate("home.mapAfterPhoto"),
                      url,
                    }))
                  : []),
                ...images
                  .filter((photo) => photo !== beforePhoto && !afterPhotos.includes(photo))
                  .map((url, index) => ({
                    label: `Complaint photo ${index + 1}`,
                    url,
                  })),
              ]
          : [
              ...(beforePhoto ? [{ label: "Before / site", url: beforePhoto }] : []),
              ...afterPhotos.map((url) => ({ label: "After work", url })),
              ...images
                .filter((photo) => photo !== beforePhoto && !afterPhotos.includes(photo))
                .map((url, index) => ({
                  label: `Complaint photo ${index + 1}`,
                  url,
                })),
            ];
        const homePopupPhotos = isResolved
          ? [
              { label: translate("home.mapBeforePhoto"), url: beforePhoto },
              ...afterPhotos.map((url) => ({
                label: translate("home.mapAfterPhoto"),
                url,
              })),
            ]
          : popupPhotos;
        const homePopupComplaint = {
          ...complaint,
          lat: position.lat,
          lng: position.lng,
          images,
          photos: {
            ...(!Array.isArray(photosRecord) ? photosRecord : {}),
            before: beforePhoto,
            site: beforePhoto,
            after: afterPhoto,
          },
          inspection: {
            ...(complaint.inspection || {}),
            sitePhoto: complaint.inspection?.sitePhoto || beforePhoto,
            completionPhoto: complaint.inspection?.completionPhoto || afterPhoto,
            completionPhotos,
          },
        };
        const reportedAt = complaint.createdAt || complaint.date;
        const parsedReportedAt = reportedAt ? new Date(reportedAt) : null;
        const reportDate = parsedReportedAt && !Number.isNaN(parsedReportedAt.getTime())
          ? parsedReportedAt.toLocaleString()
          : "Not available";
        const markerIcon = divIcon({
          className: `scm-marker${String(complaint.id || complaint._id || "") === highlightedComplaintId ? " home-map-marker-highlighted" : ""}`,
          html: getComplaintMapMarkerSvg(complaint, pinType, true, markerScale),
          iconSize: [52 * markerScale, 66 * markerScale],
          iconAnchor: [26 * markerScale, 63 * markerScale],
          popupAnchor: [0, -50 * markerScale],
        });
        const isResolvedComplaint = ["resolved", "closed"].includes(
          String(complaint.status || "").trim().toLowerCase()
        );
        const hasAssignedStaff = Boolean(
          complaint.assignedStaff || complaint.assignedStaffId
        );
        const canAssignStaff = onAssignStaff &&
          !isResolvedComplaint &&
          pinType !== "verification" &&
          !(pinType === "rework" && hasAssignedStaff);
        const renderOverlayActions = (overlayComplaint) => (
          <>
            {renderPopupActions?.(overlayComplaint)}
            {onVerifyComplaint &&
              (pinType === "verification" ||
                String(overlayComplaint.status || "").trim().toLowerCase() === "verified") && (
                <VerifierDecisionForm
                  complaint={overlayComplaint}
                  onVerify={onVerifyComplaint}
                  showVerificationDateTime={false}
                />
              )}
            {canAssignStaff && (
              <MapStaffAssignment
                complaint={overlayComplaint}
                staffOptions={staffOptions}
                staffLoading={staffLoading}
                staffLoadError={staffLoadError}
                assignmentSavingKey={assignmentSavingKey}
                onAssignStaff={onAssignStaff}
                translate={translate}
              />
            )}
          </>
        );
        const renderOverlayFooterActions = (overlayComplaint) => {
          const overlayComplaintId = String(
            overlayComplaint.id || overlayComplaint._id || ""
          );
          const currentDirectionsError =
            directionsError?.complaintId === overlayComplaintId
              ? directionsError.message
              : "";
          const isDirectionsLoading =
            directionsLoadingId === overlayComplaintId;
          const isRoadRouteLoading =
            directionsRoute?.complaintId === overlayComplaintId &&
            directionsRoute.isRouting;
          const hasDirections =
            directionsRoute?.complaintId === overlayComplaintId &&
            directionsRoute.positions?.length > 1;

          return (
            <>
              {detailedHomePopups && renderPopupActions && (
                <div className="sd-map-directions-action">
                  <button
                    type="button"
                    className="sd-map-directions-button"
                    disabled={isDirectionsLoading}
                    aria-label={translate("staff_dashboard.map_directions")}
                    onClick={() => handleShowDirections(overlayComplaint)}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M12 3 21 12l-9 9-9-9 9-9Z" />
                      <path d="M12 17V7m0 0-3.5 3.5M12 7l3.5 3.5" />
                    </svg>
                    {isDirectionsLoading
                      ? translate("staff_dashboard.map_directions_loading")
                      : translate("staff_dashboard.map_directions")}
                  </button>
                  {isRoadRouteLoading && (
                    <span className="sd-map-directions-feedback" role="status">
                      {translate("staff_dashboard.map_road_route_loading")}
                    </span>
                  )}
                  {hasDirections && !isRoadRouteLoading && (
                    <span className="sd-map-directions-feedback" role="status">
                      {translate("staff_dashboard.map_directions_shown")}
                    </span>
                  )}
                  {currentDirectionsError && (
                    <span className="sd-map-directions-feedback is-error" role="alert">
                      {currentDirectionsError}
                    </span>
                  )}
                </div>
              )}
              <ComplaintMapPdfActions
                complaint={overlayComplaint}
                onGeneratePdf={onGeneratePdf}
                onShareMarathiPdf={onShareMarathiPdf}
                generatingId={pdfGeneratingId}
                translate={translate}
                showMarathiPdf={false}
              />
            </>
          );
        };

        return (
          <React.Fragment key={complaint.id || complaint._id}>
          <Marker
            position={markerPosition}
            icon={markerIcon}
            title={`${complaint.complaintNumber || translate("admin_dashboard.map_popup_complaint_fallback")} - ${complaint.issue || complaint.issueType || translate("admin_dashboard.map_popup_reported_issue_fallback")}`}
            eventHandlers={{
              click: () => handleSelectComplaint(
                String(complaint.id || complaint._id || "")
              ),
              popupopen: () => handleSelectComplaint(
                String(complaint.id || complaint._id || "")
              ),
            }}
          >
            {!detailedHomePopups && (
            <Popup
              maxWidth={560}
              minWidth={detailedHomePopups ? 240 : 320}
              closeButton={!detailedHomePopups}
              className={`admin-map-complaint-popup${detailedHomePopups ? " home-map-popup staff-home-map-popup" : ""}${isFullscreen ? " home-map-popup-expanded" : ""}`}
              eventHandlers={{
                popupclose: () => {
                  if (!isFullscreenRef.current) {
                    setActiveComplaintId((selectedId) =>
                      String(selectedId) === String(complaint.id || complaint._id)
                        ? null
                        : selectedId
                    );
                  }
                },
              }}
            >
              <div className={`scm-popup${detailedHomePopups ? " home-map-google-popup" : ""}`}>
                {detailedHomePopups && (
                  <header className="home-map-popup-header">
                    <div className="home-map-popup-title">
                      <span>{translate("home.mapComplaintLabel")}</span>
                      <strong>{complaint.complaintNumber || translate("admin_dashboard.map_popup_complaint_fallback")}</strong>
                    </div>
                    <span className={`home-map-status ${pinType}`}>
                      {complaint.status
                        ? translate(complaint.status, { defaultValue: complaint.status })
                        : translate("admin_dashboard.map_popup_status_unavailable")}
                    </span>
                  </header>
                )}
                {pinType === "rework" && (
                  <div className="map-rework-notice" role="status">
                    {translate("admin_dashboard.map_rejected_reassign_notice", {
                      actor: getComplaintRejectionActor(complaint) ||
                        translate("admin_dashboard.map_rejected_by_unknown"),
                    })}
                  </div>
                )}
                {detailedHomePopups ? (
                  <div className="home-map-popup-body">
                    <section
                      className="home-map-popup-details"
                      aria-label={translate("home.mapComplaintDetails")}
                    >
                      <h3>{translate("home.mapComplaintDetails")}</h3>
                      <dl>
                        <div>
                          <dt>{translate("home.mapIssueLabel")}</dt>
                          <dd>{complaint.issue || complaint.issueType
                            ? translate(complaint.issue || complaint.issueType, {
                                defaultValue: complaint.issue || complaint.issueType,
                              })
                            : translate("home.mapValueUnavailable")}</dd>
                        </div>
                        <div>
                          <dt>{translate("home.mapCategoryLabel")}</dt>
                          <dd>{complaint.category
                            ? translate(complaint.category, { defaultValue: complaint.category })
                            : translate("home.mapValueUnavailable")}</dd>
                        </div>
                        <div>
                          <dt>{translate("home.mapLocationLabel")}</dt>
                          <dd>{location || translate("home.mapValueUnavailable")}</dd>
                        </div>
                        {complaint.landmark && (
                          <div>
                            <dt>{translate("home.mapLandmarkLabel")}</dt>
                            <dd>{complaint.landmark}</dd>
                          </div>
                        )}
                        <div>
                          <dt>{translate("home.mapReportedLabel")}</dt>
                          <dd>{reportDate}</dd>
                        </div>
                        {complaint.citizenName && (
                          <div>
                            <dt>{translate("home.mapReportedByLabel")}</dt>
                            <dd>{complaint.citizenName}</dd>
                          </div>
                        )}
                        {complaint.assignedStaff && (
                          <div>
                            <dt>{translate("home.mapAssignedStaffLabel")}</dt>
                            <dd>{complaint.assignedStaff}</dd>
                          </div>
                        )}
                        <div>
                          <dt>{translate("home.mapCoordinatesLabel")}</dt>
                          <dd>
                            <a
                              href={`https://www.google.com/maps/search/?api=1&query=${position.lat},${position.lng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {position.lat.toFixed(6)}, {position.lng.toFixed(6)}
                            </a>
                          </dd>
                        </div>
                        {complaint.description && (
                          <div className="home-map-popup-description">
                            <dt>{translate("home.mapDescriptionLabel")}</dt>
                            <dd>{complaint.description}</dd>
                          </div>
                        )}
                      </dl>
                    </section>
                    <section
                      className="home-map-popup-media"
                      aria-label={translate("home.mapPhotosLabel")}
                    >
                      <h3>{translate("home.mapPhotosLabel")}</h3>
                      <div className={`home-map-popup-media-grid${homePopupPhotos.filter((photo) => photo.url).length === 1 ? " is-single" : ""}`}>
                        {homePopupPhotos.map((photo, index) => (
                          photo.url ? (
                            <button
                              className="home-map-photo-trigger"
                              type="button"
                              aria-label={translate("home.mapOpenPhoto", { label: photo.label })}
                              key={`${photo.url}-${index}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                setImagePreview({
                                  url: toMediaUrl(photo.url),
                                  label: photo.label,
                                });
                              }}
                            >
                              <img src={toMediaUrl(photo.url)} alt={photo.label} loading="lazy" />
                              <span>{photo.label}</span>
                            </button>
                          ) : (
                            <div className="home-map-photo-unavailable" key={photo.label}>
                              <span>{photo.label}</span>
                              <p>{translate("home.mapPhotoUnavailable")}</p>
                            </div>
                          )
                        ))}
                        {homePopupPhotos.length === 0 && (
                          <p className="home-map-photo-empty">{translate("home.mapPhotoUnavailable")}</p>
                        )}
                      </div>
                    </section>
                  </div>
                ) : (
                  <>
                    <div className="home-map-popup-heading">
                      <strong>{complaint.complaintNumber || translate("admin_dashboard.map_popup_complaint_fallback")}</strong>
                    </div>
                    <p>
                      <b>{translate("admin_dashboard.map_popup_issue_label")}:</b>{" "}
                      {complaint.issue || complaint.issueType
                        ? translate(complaint.issue || complaint.issueType, {
                            defaultValue: complaint.issue || complaint.issueType,
                          })
                        : translate("admin_dashboard.map_popup_reported_issue_fallback")}
                    </p>
                    <p>
                      <b>{translate("admin_dashboard.map_popup_category_label")}:</b>{" "}
                      {complaint.category
                        ? translate(complaint.category, { defaultValue: complaint.category })
                        : translate("admin_dashboard.map_popup_category_unavailable")}
                    </p>
                    <p>
                      <b>{translate("admin_dashboard.map_popup_status_label")}:</b>{" "}
                      {complaint.status
                        ? translate(complaint.status, { defaultValue: complaint.status })
                        : translate("admin_dashboard.map_popup_status_unavailable")}
                    </p>
                    <p><b>{translate("admin_dashboard.map_popup_location_label")}:</b> {location || translate("admin_dashboard.map_popup_address_unprovided")}</p>
                    {complaint.landmark && <p><b>{translate("admin_dashboard.map_popup_landmark_label")}:</b> {complaint.landmark}</p>}
                    <p><b>{translate("admin_dashboard.map_popup_reported_label")}:</b> {reportDate}</p>
                    {complaint.citizenName && (
                      <p><b>{translate("admin_dashboard.map_popup_reported_by_label")}:</b> {complaint.citizenName}</p>
                    )}
                    {complaint.assignedStaff && (
                      <p><b>{translate("admin_dashboard.map_popup_assigned_staff_label")}:</b> {complaint.assignedStaff}</p>
                    )}
                    <p>
                      <b>{translate("admin_dashboard.map_popup_coordinates_label")}:</b>{" "}
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${position.lat},${position.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {position.lat.toFixed(6)}, {position.lng.toFixed(6)}
                      </a>
                    </p>
                    {complaint.description && <p>{complaint.description}</p>}
                    {popupPhotos.length > 0 && (
                      <div className="scm-popup-photos">
                        {popupPhotos.map((photo, index) => (
                          <button
                            className="admin-map-image-preview-trigger"
                            type="button"
                            aria-label={`Preview ${photo.label}`}
                            key={`${photo.url}-${index}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              setImagePreview({
                                url: toMediaUrl(photo.url),
                                label: photo.label,
                              });
                            }}
                          >
                            <img
                              src={toMediaUrl(photo.url)}
                              alt={photo.label}
                              loading="lazy"
                            />
                            <span>{photo.label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {canAssignStaff ||
                onGeneratePdf ||
                renderPopupActions ||
                (onVerifyComplaint &&
                  (pinType === "verification" ||
                    String(complaint.status || "").trim().toLowerCase() === "verified")) ? (
                  <div className="admin-map-popup-actions">
                    {renderPopupActions?.(complaint)}
                    {onVerifyComplaint &&
                      (pinType === "verification" ||
                        String(complaint.status || "").trim().toLowerCase() === "verified") && (
                        <VerifierDecisionForm
                          complaint={complaint}
                          onVerify={onVerifyComplaint}
                        />
                      )}
                    {canAssignStaff && (
                      <MapStaffAssignment
                        complaint={complaint}
                        staffOptions={staffOptions}
                        staffLoading={staffLoading}
                        staffLoadError={staffLoadError}
                        assignmentSavingKey={assignmentSavingKey}
                        onAssignStaff={onAssignStaff}
                        translate={translate}
                      />
                    )}
                    <ComplaintMapPdfActions
                      complaint={complaint}
                      onGeneratePdf={onGeneratePdf}
                      onShareMarathiPdf={onShareMarathiPdf}
                      generatingId={pdfGeneratingId}
                      translate={translate}
                    />
                  </div>
                ) : null}
              </div>
            </Popup>
            )}
          </Marker>
          {detailedHomePopups &&
            String(activeComplaintId) === String(complaint.id || complaint._id) && (
              <AdminMapComplaintOverlay
                clientId={mapClientId}
                complaint={homePopupComplaint}
                onClose={handleCloseComplaint}
                pinType={pinType}
                isStaffMap={Boolean(renderPopupActions)}
                renderPopupActions={renderOverlayActions}
                renderPopupFooterActions={renderOverlayFooterActions}
                translate={translate}
              />
            )}
          </React.Fragment>
        );
      })}
      <AdminLeafletMapControls
        translate={translate}
        isSatellite={isSatellite}
        onToggleSatellite={() => setIsSatellite((current) => !current)}
        isHeatmap={isHeatmap}
        onToggleHeatmap={() => setIsHeatmap((current) => !current)}
        reportedRange={reportedRange}
        onReportedRangeChange={onReportedRangeChange}
        statusFilter={mapStatusFilter}
        onStatusFilterChange={onMapStatusFilterChange}
        statusOptions={statusOptions}
        onResetFilters={onResetFilters}
        complaints={complaints}
        showEmptyFilterMessage={showEmptyFilterMessage}
        isFullscreen={isFullscreen}
        onFullscreenChange={handleFullscreenChange}
      />
      {imagePreview && (
        <div
          className="admin-map-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`${imagePreview.label} preview`}
          onClick={() => setImagePreview(null)}
        >
          <button
            ref={imagePreviewCloseButtonRef}
            className="admin-map-image-lightbox-close"
            type="button"
            aria-label="Close image preview"
            onClick={(event) => {
              event.stopPropagation();
              setImagePreview(null);
            }}
          >
            ×
          </button>
          <img
            src={imagePreview.url}
            alt={imagePreview.label}
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      )}
    </MapContainer>
  );
};

export default AdminComplaintsMap;
