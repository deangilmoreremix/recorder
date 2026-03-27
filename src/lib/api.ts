import {
	clearApiKey,
	getStoredApiKey,
	validateApiKeyFormat,
} from "./auth";
import type { ApiError } from "../types/auth";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

const AUTH_ERROR_CODES = new Set([401, 403]);

const getAuthHeaders = (): Record<string, string> => {
	const apiKey = getStoredApiKey();
	if (!apiKey) {
		return {};
	}

	return {
		Authorization: `Bearer ${apiKey}`,
		"X-API-Key": apiKey,
	};
};

const handleAuthError = (response: Response): void => {
	if (AUTH_ERROR_CODES.has(response.status)) {
		clearApiKey();

		const currentPath = window.location.pathname;
		if (currentPath !== "/login") {
			const returnUrl = encodeURIComponent(currentPath);
			window.location.href = `/login?returnUrl=${returnUrl}`;
		}
	}
};

const createApiError = async (response: Response): Promise<ApiError> => {
	let message = "An error occurred";
	let code = "UNKNOWN_ERROR";

	try {
		const data = (await response.json()) as { message?: string; code?: string };
		message = data.message || response.statusText;
		code = data.code || `HTTP_${response.status}`;
	} catch {
		message = response.statusText || "Unknown error";
		code = `HTTP_${response.status}`;
	}

	return {
		message,
		status: response.status,
		code,
	};
};

interface RequestConfig extends RequestInit {
	requireAuth?: boolean;
	params?: Record<string, string | number | boolean | undefined>;
}

export const apiClient = async <T = unknown>(
	endpoint: string,
	config: RequestConfig = {},
): Promise<T> => {
	const { requireAuth = true, params, ...fetchConfig } = config;

	let url = endpoint.startsWith("http")
		? endpoint
		: `${API_BASE_URL}${endpoint}`;

	if (params && Object.keys(params).length > 0) {
		const searchParams = new URLSearchParams();
		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined && value !== null) {
				searchParams.append(key, String(value));
			}
		}
		const separator = url.includes("?") ? "&" : "?";
		url = `${url}${separator}${searchParams.toString()}`;
	}

	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		...((fetchConfig.headers as Record<string, string>) || {}),
	};

	if (requireAuth) {
		const apiKey = getStoredApiKey();
		if (!apiKey) {
			throw Object.assign(new Error("API key required"), {
				status: 401,
				code: "MISSING_API_KEY",
			} as ApiError);
		}
		Object.assign(headers, getAuthHeaders());
	}

	const response = await fetch(url, {
		...fetchConfig,
		headers,
	});

	if (!response.ok) {
		handleAuthError(response);
		const error = await createApiError(response);
		throw Object.assign(new Error(error.message), error);
	}

	if (response.status === 204) {
		return undefined as T;
	}

	return response.json() as Promise<T>;
};

export const apiGet = <T = unknown>(
	endpoint: string,
	config?: Omit<RequestConfig, "method">,
): Promise<T> => {
	return apiClient<T>(endpoint, { ...config, method: "GET" });
};

export const apiPost = <T = unknown>(
	endpoint: string,
	body?: unknown,
	config?: Omit<RequestConfig, "method" | "body">,
): Promise<T> => {
	return apiClient<T>(endpoint, {
		...config,
		method: "POST",
		body: body ? JSON.stringify(body) : undefined,
	});
};

export const apiPut = <T = unknown>(
	endpoint: string,
	body?: unknown,
	config?: Omit<RequestConfig, "method" | "body">,
): Promise<T> => {
	return apiClient<T>(endpoint, {
		...config,
		method: "PUT",
		body: body ? JSON.stringify(body) : undefined,
	});
};

export const apiDelete = <T = unknown>(
	endpoint: string,
	config?: Omit<RequestConfig, "method">,
): Promise<T> => {
	return apiClient<T>(endpoint, { ...config, method: "DELETE" });
};

export const validateApiKey = async (apiKey: string): Promise<boolean> => {
	if (!validateApiKeyFormat(apiKey)) {
		return false;
	}

	try {
		await apiClient("/auth/validate", {
			method: "POST",
			body: JSON.stringify({ apiKey }),
			requireAuth: false,
		});
		return true;
	} catch (error) {
		const apiError = error as ApiError;
		return apiError.status === 200;
	}
};

export { API_BASE_URL, AUTH_ERROR_CODES };
