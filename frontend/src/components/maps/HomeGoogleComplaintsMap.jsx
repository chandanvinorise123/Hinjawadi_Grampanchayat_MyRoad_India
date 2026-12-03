import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  GoogleMap,
  InfoWindow,
  Marker,
  useJsApiLoader,
} from "@react-google-maps/api";
import { apiFetch } from "../../utils/apiClient";
import { toMediaUrl } from "../../utils/dashboardApi";
import logo from "../../assets/logo.jpeg";
import {
  getComplaintMapMarkerScale,
  getComplaintMapMarkerIcon,
  getComplaintRejectionActor,
} from "./complaintMapMarker";
import { getHomeComplaintMapPinType } from "./homeComplaintMapPinType";
import {
  getComplaintAgeInDays,
  getComplaintReportedDate,
} from "./homeComplaintMapFilters";
import { generateComplaintPdf } from "../../utils/complaintPdf";

const libraries = ["places"];
const defaultCenter = { lat: 18.5913, lng: 73.7389 };
const mapOptions = {
  streetViewControl: false,
  mapTypeControl: false,
  fullscreenControl: true,
  zoomControl: true,
  scrollwheel: true,
  gestureHandling: "greedy",
};

const formatDate = (value) => {
  const dateOnly = typeof value === "string"
    ? value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    : null;
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : value
      ? new Date(value)
      : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString()
    : "Not available";
};

export const HomeComplaintPopup = ({
  clientId,
  complaint,
  onClose,
  translate,
  isMapFullscreen,
  largePopup = false,
  renderPopupActions,
  renderPopupFooterActions,
  pinTypeOverride,
}) => {
  const navigate = useNavigate();
  const [sawThisCount, setSawThisCount] = useState(complaint.sawThisCount || 0);
  const [hasSeenThis, setHasSeenThis] = useState(Boolean(complaint.hasSeenThis));
  const [submittingSawThis, setSubmittingSawThis] = useState(false);
  const [sawThisError, setSawThisError] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [previewPhoto, setPreviewPhoto] = useState(null);
  const pinType = pinTypeOverride || getHomeComplaintMapPinType(complaint);
  const isResolved = pinType === "resolved";
  const images = [
    ...(Array.isArray(complaint.images) ? complaint.images : []),
    ...(Array.isArray(complaint.citizenPhotos) ? complaint.citizenPhotos : []),
  ].filter((photo, index, allPhotos) => photo && allPhotos.indexOf(photo) === index);
  const beforePhoto = pinType === "open"
    ? images[0] || complaint.photos?.before || ""
    : complaint.inspection?.sitePhoto ||
      complaint.photos?.site ||
      complaint.photos?.before ||
      images[0] ||
      "";
  const completionPhotos = Array.isArray(complaint.inspection?.completionPhotos)
    ? complaint.inspection.completionPhotos
        .map((photo) => photo?.url || photo?.path || photo?.filePath || photo)
        .filter((photo) => typeof photo === "string" && photo)
    : [];
  const afterPhotos = [...new Set([
    ...completionPhotos,
    complaint.inspection?.completionPhoto || complaint.photos?.after || "",
  ].filter((photo) => typeof photo === "string" && photo))];
  const popupPhotos = isResolved
    ? [
      { label: translate("home.mapBeforePhoto"), url: beforePhoto },
      ...afterPhotos.map((url) => ({
        label: translate("home.mapAfterPhoto"),
        url,
      })),
    ]
    : pinType === "open"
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
      ];
  const availablePopupPhotos = popupPhotos.filter((photo) => photo.url);
  const reportedAt = getComplaintReportedDate(complaint);
  const complaintAgeDays = getComplaintAgeInDays(complaint);
  const complaintNumber = complaint.complaintNumber || "";
  const complaintLabel = complaintNumber || translate("home.mapComplaint");
  const position = {
    lat: Number(complaint.lat),
    lng: Number(complaint.lng),
  };

  useEffect(() => {
    if (!previewPhoto) return undefined;

    const closePreviewOnEscape = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setPreviewPhoto(null);
      }
    };
    window.addEventListener("keydown", closePreviewOnEscape, true);
    return () => window.removeEventListener("keydown", closePreviewOnEscape, true);
  }, [previewPhoto]);
  const handleDownloadMarathiPdf = async () => {
    setActionError("");
    setActionNotice("");
    setIsGeneratingPdf(true);
    try {
      await generateComplaintPdf(complaint, "mr");
    } catch (error) {
      console.error("Failed to generate Marathi complaint PDF:", error);
      setActionError(translate("home.mapPdfDownloadError"));
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleShareComplaint = async () => {
    setActionError("");
    setActionNotice("");
    if (!complaintNumber) {
      setActionError(translate("home.mapShareError"));
      return;
    }

    const url = new URL(
      `/complaint-pdf/${encodeURIComponent(complaintNumber)}?language=mr`,
      window.location.origin
    ).toString();
    const title = translate("home.mapShareTitle", {
      complaintNumber,
    });
    const text = translate("home.mapShareText", {
      complaintNumber,
    });

    try {
      if (typeof window.navigator.share === "function") {
        await window.navigator.share({ title, text, url });
        setActionNotice(translate("home.mapShareSuccess"));
      } else if (window.navigator.clipboard?.writeText) {
        await window.navigator.clipboard.writeText(`${text}\n${url}`);
        setActionNotice(translate("home.mapShareCopied"));
      } else {
        throw new Error("Sharing is unavailable in this browser.");
      }
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error("Failed to share complaint:", error);
      setActionError(translate("home.mapShareError"));
    }
  };

  const handleTrackComplaint = () => {
    if (!complaintNumber) {
      setActionError(translate("home.mapTrackError"));
      return;
    }
    navigate("/complaint-progress", {
      state: { trackComplaintNumber: complaintNumber },
    });
  };

  const handleSawThis = async () => {
    if (!clientId || hasSeenThis || submittingSawThis) return;

    setSubmittingSawThis(true);
    setSawThisError(false);
    try {
      const complaintId = complaint.id || complaint._id;
      const response = await apiFetch(
        `/map/complaints/${encodeURIComponent(complaintId)}/saw-this`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ clientId }),
        }
      );
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to record acknowledgement");
      }

      setSawThisCount(result.sawThisCount);
      setHasSeenThis(result.hasSeenThis);
    } catch (error) {
      console.error("Failed to record map complaint acknowledgement:", error);
      setSawThisError(true);
    } finally {
      setSubmittingSawThis(false);
    }
  };

  return (
    <>
      <div
        className={`scm-popup home-map-google-popup${
          isMapFullscreen ? " home-map-google-popup-fullscreen" : ""
        }${largePopup ? " home-map-google-popup-large" : ""}`}
      >
        <header className="home-map-popup-header">
          {isMapFullscreen && (
            <a
              className="home-map-popup-brand"
              href="https://myroadindia.com/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="MyRoad India Home"
            >
              <img src={logo} alt="My Road India" />
            </a>
          )}
          <div className="home-map-popup-title">
            <span>{translate("home.mapComplaintLabel")}</span>
            <strong>{complaintLabel}</strong>
          </div>
          <span className={`home-map-status ${pinType}`}>
            {complaint.status || translate("home.mapStatusUnavailable")}
          </span>
          <button
            className="home-map-google-popup-close"
            type="button"
            aria-label={translate("home.mapCloseComplaint")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        {pinType === "rework" && (
          <div className="map-rework-notice" role="status">
            {translate("admin_dashboard.map_rejected_reassign_notice", {
              actor: getComplaintRejectionActor(complaint) ||
                translate("admin_dashboard.map_rejected_by_unknown"),
            })}
          </div>
        )}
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
                  : translate("home.mapIssueUnavailable")}</dd>
              </div>
              <div>
                <dt>{translate("home.mapCategoryLabel")}</dt>
                <dd>{complaint.category
                  ? translate(complaint.category, { defaultValue: complaint.category })
                  : translate("home.mapValueUnavailable")}</dd>
              </div>
              {complaint.landmark && (isMapFullscreen || largePopup) && (
                <div>
                  <dt>{translate("home.mapLandmarkLabel")}</dt>
                  <dd>{complaint.landmark}</dd>
                </div>
              )}
              <div>
                <dt>{translate("home.mapReportedLabel")}</dt>
                <dd>{formatDate(reportedAt)}</dd>
              </div>
              {complaintAgeDays !== null && (
                <div>
                  <dt>{translate("home.mapAgeLabel")}</dt>
                  <dd>{translate("home.mapAgeValue", { days: complaintAgeDays })}</dd>
                </div>
              )}
              {complaint.citizenName && (
                <div>
                  <dt>{translate("home.mapReportedByLabel")}</dt>
                  <dd>****</dd>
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
              {complaint.description && (isMapFullscreen || largePopup) && (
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
            <div className={`home-map-popup-media-grid${availablePopupPhotos.length === 1 ? " is-single" : ""}`}>
              {popupPhotos.map((photo, index) => (
                photo.url ? (
                  <button
                    className="home-map-photo-trigger"
                    type="button"
                    key={`${photo.url}-${index}`}
                    aria-label={translate("home.mapOpenPhoto", { label: photo.label })}
                    onClick={() => setPreviewPhoto(photo)}
                  >
                    <img
                      src={toMediaUrl(photo.url)}
                      alt={photo.label}
                      loading="lazy"
                    />
                    <span>{photo.label}</span>
                  </button>
                ) : (
                  <div className="home-map-photo-unavailable" key={photo.label}>
                    <span>{photo.label}</span>
                    <p>{translate("home.mapPhotoUnavailable")}</p>
                  </div>
                )
              ))}
              {popupPhotos.length === 0 && (
                <p className="home-map-photo-empty">{translate("home.mapPhotoUnavailable")}</p>
              )}
            </div>
          </section>
        </div>
        {renderPopupActions?.(complaint)}
        <div className="home-map-popup-actions" role="group" aria-label={translate("home.mapComplaintActions")}>
          <button
            type="button"
            className="home-map-popup-action-primary"
            disabled={isGeneratingPdf}
            onClick={handleDownloadMarathiPdf}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 18v3h14v-3" />
            </svg>
            {isGeneratingPdf
              ? translate("home.mapPdfGenerating")
              : translate("home.mapDownloadMarathiPdf")}
          </button>
          <button type="button" onClick={handleShareComplaint}>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <path d="m8.7 10.6 6.6-4.2m-6.6 7 6.6 4.1" />
            </svg>
            {translate("home.mapShareComplaint")}
          </button>
          <button type="button" onClick={handleTrackComplaint}>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M4 19V5m0 14h16M8 15l4-4 3 2 5-6" />
              <path d="M16 7h4v4" />
            </svg>
            {translate("home.mapTrackComplaint")}
          </button>
        </div>
        {actionError && <p className="home-map-popup-action-feedback" role="alert">{actionError}</p>}
        {actionNotice && <p className="home-map-popup-action-feedback is-success" role="status">{actionNotice}</p>}
        <div className={`home-map-popup-footer${renderPopupFooterActions ? " has-extra-actions" : ""}`}>
          {renderPopupFooterActions?.(complaint)}
          <div className="home-map-saw-this">
            <button
              type="button"
              onClick={handleSawThis}
              disabled={!clientId || hasSeenThis || submittingSawThis}
              aria-pressed={hasSeenThis}
            >
              {translate("home.mapSawThis")}
            </button>
            <span className="home-map-view-count">
              {translate("home.mapViewCount", { count: sawThisCount })}
            </span>
            {(sawThisError || !clientId) && (
              <span role="alert">{translate("home.mapSawThisError")}</span>
            )}
          </div>
        </div>
      </div>
      {previewPhoto && createPortal(
        <div
          className="home-map-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={translate("home.mapPhotoPreview")}
          onClick={(event) => {
            event.stopPropagation();
            if (event.target === event.currentTarget) setPreviewPhoto(null);
          }}
        >
          <button
            className="home-map-image-lightbox-close"
            type="button"
            aria-label={translate("home.mapClosePhoto")}
            onClick={(event) => {
              event.stopPropagation();
              setPreviewPhoto(null);
            }}
            autoFocus
          >
            ×
          </button>
          <figure>
            <img src={toMediaUrl(previewPhoto.url)} alt={previewPhoto.label} />
            <figcaption>{previewPhoto.label}</figcaption>
          </figure>
        </div>,
        isMapFullscreen && document.fullscreenElement
          ? document.fullscreenElement
          : document.body
      )}
    </>
  );
};

const HomeGoogleComplaintsMap = ({
  complaints,
  center,
  boundaryGeoJson,
  mapClassName,
  translate,
  showSatelliteToggle,
  clientId,
  fitBoundaryOnly = false,
  fullscreenFitBoundaryOnly = false,
  popupExpanded = false,
}) => {
  const { isLoaded, loadError } = useJsApiLoader({
    id: "google-map-script",
    googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "",
    libraries,
  });
  const [map, setMap] = useState(null);
  const [mapTypeControlContainer, setMapTypeControlContainer] = useState(null);
  const [selectedComplaintId, setSelectedComplaintId] = useState(null);
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const isPopupExpanded = popupExpanded || isMapFullscreen;
  const [zoom, setZoom] = useState(12);
  const [mapTypeId, setMapTypeId] = useState("roadmap");
  const fallbackLat = center?.lat ?? defaultCenter.lat;
  const fallbackLng = center?.lng ?? defaultCenter.lng;
  const selectedComplaint = complaints.find(
    (complaint) => (complaint.id || complaint._id) === selectedComplaintId
  );
  const wasMapFullscreen = useRef(false);
  const fullscreenFitTimeout = useRef(null);
  const selectedComplaintIdRef = useRef(null);

  const toggleMapType = () => {
    const nextMapTypeId = mapTypeId === "satellite" ? "roadmap" : "satellite";
    setMapTypeId(nextMapTypeId);
    map?.setMapTypeId(nextMapTypeId);
  };

  const handleComplaintMarkerClick = async (complaint) => {
    const complaintId = String(complaint.id || complaint._id);
    if (selectedComplaintIdRef.current === complaintId) return;

    selectedComplaintIdRef.current = complaintId;
    setSelectedComplaintId(complaintId);
  };

  const closeSelectedComplaint = () => {
    selectedComplaintIdRef.current = null;
    setSelectedComplaintId(null);
  };

  const handleMapLoad = (loadedMap) => {
    setMap(loadedMap);

    if (showSatelliteToggle) {
      const controlContainer = document.createElement("div");
      loadedMap.controls[window.google.maps.ControlPosition.TOP_LEFT].push(
        controlContainer
      );
      setMapTypeControlContainer(controlContainer);
    }
  };

  const handleMapUnmount = (unmountedMap) => {
    if (mapTypeControlContainer) {
      const controlPosition = window.google?.maps?.ControlPosition?.TOP_LEFT;
      const controls = controlPosition === undefined
        ? null
        : unmountedMap.controls?.[controlPosition];
      const controlArray = controls?.getArray?.();
      const controlIndex = controlArray?.indexOf(mapTypeControlContainer);
      if (typeof controlIndex === "number" && controlIndex !== -1) {
        controls.removeAt(controlIndex);
      }
    }

    setMapTypeControlContainer(null);
    setMap(null);
  };

  const coordinatesKey = useMemo(
    () => complaints
      .map((complaint) => `${Number(complaint.lat)},${Number(complaint.lng)}`)
      .sort()
      .join("|"),
    [complaints]
  );

  const markersByLocation = useMemo(
    () => complaints.reduce((groups, complaint) => {
      const key = `${Number(complaint.lat)},${Number(complaint.lng)}`;
      groups.set(key, [...(groups.get(key) || []), complaint.id || complaint._id]);
      return groups;
    }, new Map()),
    [complaints]
  );
  const selectedComplaintPosition = useMemo(() => {
    if (!selectedComplaint) return null;

    const lat = Number(selectedComplaint.lat);
    const lng = Number(selectedComplaint.lng);
    const sameLocationIds = markersByLocation.get(`${lat},${lng}`) || [];
    const selectedId = selectedComplaint.id || selectedComplaint._id;
    const sameLocationIndex = sameLocationIds.indexOf(selectedId);

    return sameLocationIds.length > 1
      ? {
          lat: lat + (sameLocationIndex - (sameLocationIds.length - 1) / 2) * 0.00018,
          lng,
        }
      : { lat, lng };
  }, [selectedComplaint, markersByLocation]);

  const fitMapToContent = useCallback(() => {
    if (!map) return;

    const bounds = new window.google.maps.LatLngBounds();
    let hasBounds = false;

    map.data.forEach((feature) => {
      const geometry = feature.getGeometry();
      if (!geometry) return;
      geometry.forEachLatLng((point) => {
        bounds.extend(point);
        hasBounds = true;
      });
    });
    coordinatesKey.split("|").filter(Boolean).forEach((coordinate) => {
      const [lat, lng] = coordinate.split(",").map(Number);
      bounds.extend({ lat, lng });
      hasBounds = true;
    });

    if (hasBounds) {
      map.fitBounds(bounds, 32);
    } else {
      map.setCenter({ lat: fallbackLat, lng: fallbackLng });
      map.setZoom(12);
    }
  }, [map, coordinatesKey, fallbackLat, fallbackLng]);

  const fitMapToBoundary = useCallback(() => {
    if (!map) return;

    const bounds = new window.google.maps.LatLngBounds();
    let hasBounds = false;

    map.data.forEach((feature) => {
      const geometry = feature.getGeometry();
      if (!geometry) return;
      geometry.forEachLatLng((point) => {
        bounds.extend(point);
        hasBounds = true;
      });
    });

    if (hasBounds) {
      map.fitBounds(bounds, 32);
    } else {
      fitMapToContent();
    }
  }, [map, fitMapToContent]);

  useEffect(() => {
    if (!map || !boundaryGeoJson) return;

    const existingFeatures = [];
    map.data.forEach((feature) => existingFeatures.push(feature));
    existingFeatures.forEach((feature) => map.data.remove(feature));
    map.data.addGeoJson(boundaryGeoJson);
    map.data.setStyle({
      fillOpacity: 0,
      strokeColor: "#d21919",
      strokeOpacity: 1,
      strokeWeight: 3,
      clickable: false,
    });
  }, [map, boundaryGeoJson]);

  useEffect(() => {
    if (!map) return undefined;

    const updateZoom = () => {
      const currentZoom = map.getZoom();
      if (typeof currentZoom === "number") setZoom(currentZoom);
    };
    updateZoom();
    const listener = map.addListener("zoom_changed", updateZoom);

    return () => listener?.remove();
  }, [map]);

  useEffect(() => {
    (fitBoundaryOnly ? fitMapToBoundary : fitMapToContent)();
  }, [fitBoundaryOnly, fitMapToBoundary, fitMapToContent, boundaryGeoJson]);

  useEffect(() => {
    if (!map) return undefined;

    const mapElement = map.getDiv();
    const handleFullscreenChange = () => {
      const fullscreenElement = document.fullscreenElement;
      const isMapFullscreen = Boolean(
        fullscreenElement &&
          (
            fullscreenElement === mapElement ||
            mapElement.contains(fullscreenElement) ||
            fullscreenElement.contains(mapElement)
          )
      );

      if (wasMapFullscreen.current !== isMapFullscreen) {
        wasMapFullscreen.current = isMapFullscreen;
        setIsMapFullscreen(isMapFullscreen);
        if (!isMapFullscreen) {
          selectedComplaintIdRef.current = null;
          setSelectedComplaintId(null);
        }
        window.clearTimeout(fullscreenFitTimeout.current);
        fullscreenFitTimeout.current = window.setTimeout(() => {
          window.google.maps.event.trigger(map, "resize");
          window.requestAnimationFrame(
            isMapFullscreen && fullscreenFitBoundaryOnly
              ? fitMapToBoundary
              : fitMapToContent
          );
        }, 300);
      }
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.clearTimeout(fullscreenFitTimeout.current);
    };
  }, [map, fitMapToContent, fitMapToBoundary, fullscreenFitBoundaryOnly]);

  if (loadError) {
    return (
      <div className={mapClassName} role="alert">
        {translate("home.mapLoadError")}
      </div>
    );
  }

  if (!isLoaded) {
    return <div className={mapClassName} role="status">{translate("home.mapLoading")}</div>;
  }

  return (
    <div className="home-google-map-shell">
      {mapTypeControlContainer && createPortal(
        <button
          className="home-google-map-type-button"
          type="button"
          aria-label={translate(
            mapTypeId === "satellite" ? "home.mapRoadmapView" : "home.mapSatelliteView"
          )}
          aria-pressed={mapTypeId === "satellite"}
          onClick={toggleMapType}
        >
          {translate(
            mapTypeId === "satellite" ? "home.mapRoadmapView" : "home.mapSatelliteView"
          )}
        </button>,
        mapTypeControlContainer
      )}
      <GoogleMap
        mapContainerClassName={mapClassName}
        center={center || defaultCenter}
        zoom={12}
        options={{ ...mapOptions, mapTypeId }}
        onLoad={handleMapLoad}
        onUnmount={handleMapUnmount}
      >
      {complaints.map((complaint) => {
        const id = complaint.id || complaint._id;
        const position = {
          lat: Number(complaint.lat),
          lng: Number(complaint.lng),
        };
        const sameLocationIds =
          markersByLocation.get(`${position.lat},${position.lng}`) || [];
        const sameLocationIndex = sameLocationIds.indexOf(id);
        const markerPosition = sameLocationIds.length > 1
          ? {
              lat: position.lat +
                (sameLocationIndex - (sameLocationIds.length - 1) / 2) * 0.00018,
              lng: position.lng,
            }
          : position;
        const pinType = getHomeComplaintMapPinType(complaint);
        const markerScale = getComplaintMapMarkerScale(zoom);
        const scaledMarkerIcon = getComplaintMapMarkerIcon(
          complaint,
          undefined,
          pinType,
          true,
          markerScale
        );
        return (
          <React.Fragment key={id}>
            <Marker
              position={markerPosition}
              icon={scaledMarkerIcon}
              title={`${complaint.complaintNumber || "Complaint"} - ${complaint.issue || complaint.issueType || "Reported issue"}`}
              onClick={() => handleComplaintMarkerClick(complaint)}
            />
          </React.Fragment>
        );
      })}
      {selectedComplaint && selectedComplaintPosition && (
        <InfoWindow
          key={`${selectedComplaint.id || selectedComplaint._id}-${isPopupExpanded ? "expanded" : "normal"}`}
          position={selectedComplaintPosition}
          options={{
            disableAutoPan: true,
            headerDisabled: true,
            maxWidth: isPopupExpanded ? 620 : 380,
          }}
          onCloseClick={closeSelectedComplaint}
        >
          <HomeComplaintPopup
            key={`${selectedComplaint.id || selectedComplaint._id}-${selectedComplaint.sawThisCount || 0}-${Boolean(selectedComplaint.hasSeenThis)}`}
            clientId={clientId}
            complaint={selectedComplaint}
            onClose={closeSelectedComplaint}
            translate={translate}
            isMapFullscreen={isPopupExpanded}
          />
        </InfoWindow>
      )}
      </GoogleMap>
    </div>
  );
};

export default HomeGoogleComplaintsMap;
