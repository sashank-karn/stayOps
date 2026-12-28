export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: "admin" | "property_manager" | "tenant" | string;
  is_verified?: boolean;
  phone?: string;
  authenticated?: boolean;
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem("stayops_token");
  } catch {
    return null;
  }
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("stayops_user");
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function setStoredAuth(user: AuthUser, token?: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("stayops_user", JSON.stringify(user));
    if (token) {
      localStorage.setItem("stayops_token", token);
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

export function clearStoredAuth(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("stayops_user");
    localStorage.removeItem("stayops_token");
  } catch {
    // Ignore
  }
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });
}

export async function logoutSession(): Promise<void> {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch {
    // Always clear client state even if network fails
  } finally {
    clearStoredAuth();
  }
}
