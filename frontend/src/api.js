const API_URL = "http://localhost:3001/api";

const currentUserId = () => {
  try {
    const saved = JSON.parse(localStorage.getItem("queuesmart.user"));
    return saved?.id ?? null;
  } catch {
    return null;
  }
};

const request = async (method, path, body) => {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(currentUserId() && { "x-user-id": String(currentUserId()) }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const error = new Error(data?.error || `Request failed (${res.status}).`);
    error.status = res.status;
    error.fields = data?.fields;
    throw error;
  }

  return data;
};

const filenameFrom = (disposition, fallback) => {
  const match = /filename="?([^"]+)"?/.exec(disposition || "");
  return match ? match[1] : fallback;
};

export const apiDownload = async (path, fallbackName = "report.csv") => {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { ...(currentUserId() && { "x-user-id": String(currentUserId()) }) },
  });

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const error = new Error(data?.error || `Download failed (${res.status}).`);
    error.status = res.status;
    error.fields = data?.fields;
    throw error;
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filenameFrom(res.headers.get("Content-Disposition"), fallbackName);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export const apiGet = (path) => request("GET", path);
export const apiPost = (path, body) => request("POST", path, body);
export const apiPatch = (path, body) => request("PATCH", path, body);
export const apiDelete = (path) => request("DELETE", path);
