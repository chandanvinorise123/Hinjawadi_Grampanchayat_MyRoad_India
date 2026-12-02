export const PHOTON_API_URL = "https://photon.komoot.io";

export const getPhotonFeatureLabel = (properties = {}) => {
  const streetAddress = [properties.housenumber, properties.street]
    .filter(Boolean)
    .join(" ");

  return [...new Set([
    properties.name,
    streetAddress,
    properties.neighbourhood,
    properties.suburb,
    properties.locality,
    properties.city || properties.town || properties.village,
    properties.district,
    properties.state,
  ].filter(Boolean))]
    .join(", ");
};
