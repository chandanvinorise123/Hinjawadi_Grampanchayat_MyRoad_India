import React, { useEffect, useMemo, useState } from "react";
import HomeLeafletComplaintsMap from "./HomeLeafletComplaintsMap";
import { isWithinReportedRange } from "./homeComplaintMapFilters";
import { getHomeComplaintMapIndicatorType } from "./homeComplaintMapPinType";
import getHomeMapClientId from "../../utils/homeMapClientId";

const DEFAULT_CENTER = { lat: 18.5913, lng: 73.7389 };
const DEFAULT_MAP_FILTERS = {
  reportedRange: "all",
  statusFilter: "all",
  categoryFilter: "all",
  priorityFilter: "all",
};

const normalizeCoordinates = (complaint) => {
  const latitudeValue = complaint.lat ??
    complaint.coordinates?.latitude ??
    complaint.coordinates?.lat;
  const longitudeValue = complaint.lng ??
    complaint.coordinates?.longitude ??
    complaint.coordinates?.lng;
  const lat = Number(latitudeValue);
  const lng = Number(longitudeValue);

  if (
    latitudeValue === null ||
    latitudeValue === undefined ||
    latitudeValue === "" ||
    longitudeValue === null ||
    longitudeValue === undefined ||
    longitudeValue === "" ||
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90 ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  return { ...complaint, lat, lng };
};

const DashboardComplaintsMap = ({
  complaints = [],
  center,
  translate = (key) => key,
  mapScopedOverlay = false,
  selectedComplaintId = null,
  onMapClick,
  onComplaintSelect,
  onComplaintClose,
  onVisibleComplaintsChange,
  largePopup = false,
  renderPopupActions,
  highlightVerificationRequests = true,
  highlightReworkRequests = true,
  pinTypeFilter,
  onPinTypeFilterChange,
  resetFiltersKey,
  publicPinIndicatorsOnly = false,
  pinTypeStatusFilter = false,
}) => {
  const [boundaryGeoJson, setBoundaryGeoJson] = useState(null);
  const [boundaryError, setBoundaryError] = useState(false);
  const [mapFilters, setMapFilters] = useState(() => ({
    ...DEFAULT_MAP_FILTERS,
    resetKey: resetFiltersKey,
  }));
  const [internalPinTypeFilter, setInternalPinTypeFilter] = useState("all");
  const activeMapFilters = resetFiltersKey !== undefined &&
    mapFilters.resetKey !== resetFiltersKey
    ? DEFAULT_MAP_FILTERS
    : mapFilters;
  const activePinTypeFilter = pinTypeFilter ?? internalPinTypeFilter;
  const updatePinTypeFilter =
    onPinTypeFilterChange ?? setInternalPinTypeFilter;
  const [dashboardMapClientId] = useState(() =>
    mapScopedOverlay ? getHomeMapClientId() : null
  );

  const locatedComplaints = useMemo(
    () => complaints.map(normalizeCoordinates).filter(Boolean),
    [complaints]
  );
  const categories = useMemo(
    () => [...new Set(locatedComplaints.map((complaint) => complaint.category).filter(Boolean))].sort(),
    [locatedComplaints]
  );
  const statuses = useMemo(
    () => [...new Set(locatedComplaints.map((complaint) => complaint.status).filter(Boolean))].sort(),
    [locatedComplaints]
  );
  const priorities = useMemo(
    () => [...new Set(locatedComplaints.map((complaint) => complaint.priority).filter(Boolean))].sort(),
    [locatedComplaints]
  );
  const statusOptions = pinTypeStatusFilter
    ? [
        { value: "all", label: translate("home.mapAllStatuses") },
        { value: "open", label: translate("admin_dashboard.map_pin_new") },
        { value: "assigned", label: translate("admin_dashboard.map_pin_assigned") },
        { value: "resolved", label: translate("admin_dashboard.map_pin_resolved") },
      ]
    : [
        { value: "all", label: translate("home.mapAllStatuses") },
        ...statuses.map((status) => ({ value: status, label: status })),
      ];

  const visibleComplaints = useMemo(
    () => locatedComplaints.filter((complaint) =>
      isWithinReportedRange(complaint, activeMapFilters.reportedRange) &&
      (activePinTypeFilter === "all" ||
        getHomeComplaintMapIndicatorType(complaint) === activePinTypeFilter) &&
      (pinTypeStatusFilter ||
        activeMapFilters.statusFilter === "all" ||
        complaint.status === activeMapFilters.statusFilter) &&
      (activeMapFilters.categoryFilter === "all" ||
        complaint.category === activeMapFilters.categoryFilter) &&
      (activeMapFilters.priorityFilter === "all" ||
        complaint.priority === activeMapFilters.priorityFilter)
    ),
    [activeMapFilters, activePinTypeFilter, locatedComplaints, pinTypeStatusFilter]
  );

  useEffect(() => {
    if (!onVisibleComplaintsChange) return;
    onVisibleComplaintsChange(visibleComplaints);
  }, [onVisibleComplaintsChange, visibleComplaints]);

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
        ) {
          throw new Error("Unable to load the Hinjawadi boundary GeoJSON");
        }

        if (active) {
          setBoundaryGeoJson(boundary);
          setBoundaryError(false);
        }
      } catch (error) {
        console.error("Failed to fetch dashboard map boundary:", error);
        if (active) setBoundaryError(true);
      }
    };

    fetchBoundary();
    return () => {
      active = false;
    };
  }, []);

  const resetFilters = () => {
    setMapFilters({
      ...DEFAULT_MAP_FILTERS,
      resetKey: resetFiltersKey,
    });
    updatePinTypeFilter("all");
  };
  const updateMapFilter = (filter, value) => {
    setMapFilters((current) => {
      const base = resetFiltersKey !== undefined &&
        current.resetKey !== resetFiltersKey
        ? { ...DEFAULT_MAP_FILTERS, resetKey: resetFiltersKey }
        : current;
      return { ...base, [filter]: value };
    });
  };
  const mapCenter = center ||
    (locatedComplaints[0]
      ? { lat: locatedComplaints[0].lat, lng: locatedComplaints[0].lng }
      : DEFAULT_CENTER);

  return (
    <>
      {boundaryError && (
        <p className="home-map-message" role="alert">
          {translate("home.mapBoundaryError")}
        </p>
      )}
      <HomeLeafletComplaintsMap
        complaints={locatedComplaints}
        visibleComplaints={visibleComplaints}
        center={mapCenter}
        boundaryGeoJson={boundaryGeoJson}
        mapClassName="dashboard-complaints-map home-live-complaints-map"
        translate={translate}
        clientId={dashboardMapClientId}
        popupExpanded={mapScopedOverlay}
        overlayWithinMap={mapScopedOverlay}
        selectedComplaintId={selectedComplaintId}
        onMapClick={onMapClick}
        onComplaintSelect={onComplaintSelect}
        onComplaintClose={onComplaintClose}
        largePopup={largePopup}
        renderPopupActions={renderPopupActions}
        highlightVerificationRequests={highlightVerificationRequests}
        highlightReworkRequests={highlightReworkRequests}
        persistSelectedComplaint={false}
        fullscreenFitBoundaryOnly
        showZoomControl={false}
        reportedRange={activeMapFilters.reportedRange}
        onReportedRangeChange={(value) => updateMapFilter("reportedRange", value)}
        statusFilter={pinTypeStatusFilter
          ? activePinTypeFilter
          : activeMapFilters.statusFilter}
        onStatusFilterChange={pinTypeStatusFilter
          ? updatePinTypeFilter
          : (value) => updateMapFilter("statusFilter", value)}
        pinTypeFilter={activePinTypeFilter}
        onPinTypeFilterChange={updatePinTypeFilter}
        statusOptions={statusOptions}
        categoryFilter={activeMapFilters.categoryFilter}
        onCategoryFilterChange={(value) => updateMapFilter("categoryFilter", value)}
        categories={categories}
        priorityFilter={activeMapFilters.priorityFilter}
        onPriorityFilterChange={(value) => updateMapFilter("priorityFilter", value)}
        priorityOptions={priorities}
        onResetFilters={resetFilters}
        showPinIndicators
        publicPinIndicatorsOnly={publicPinIndicatorsOnly}
        showMiniMapZoomControl
        scrollPageOverMap
      />
    </>
  );
};

export default DashboardComplaintsMap;
