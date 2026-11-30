const getHomeMapClientId = () => {
  try {
    const storedId = window.localStorage.getItem("homeMapClientId");
    if (storedId) return storedId;

    const clientId = window.crypto?.randomUUID
      ? window.crypto.randomUUID()
      : `map-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem("homeMapClientId", clientId);
    return clientId;
  } catch (error) {
    console.error("Unable to persist map visitor ID:", error);
    return null;
  }
};

export default getHomeMapClientId;
