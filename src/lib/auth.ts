import type { ApiKeyData } from "../types/auth";

const API_KEY_STORAGE_KEY = "remotion_recorder_api_key";
const ENCRYPTION_KEY = "remotion_recorder_key_v1";

const API_KEY_MIN_LENGTH = 32;
const API_KEY_PATTERN = /^[a-zA-Z0-9_-]+$/;

const xorEncrypt = (text: string, key: string): string => {
	let result = "";
	for (let i = 0; i < text.length; i++) {
		result += String.fromCharCode(
			text.charCodeAt(i) ^ key.charCodeAt(i % key.length),
		);
	}
	return btoa(result);
};

const xorDecrypt = (encrypted: string, key: string): string => {
	try {
		const text = atob(encrypted);
		let result = "";
		for (let i = 0; i < text.length; i++) {
			result += String.fromCharCode(
				text.charCodeAt(i) ^ key.charCodeAt(i % key.length),
			);
		}
		return result;
	} catch {
		return "";
	}
};

export const generateApiKey = (): string => {
	const chars =
		"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
	const keyLength = 48;
	let result = "live_";

	const randomValues = new Uint8Array(keyLength - 5);
	crypto.getRandomValues(randomValues);

	for (let i = 0; i < keyLength - 5; i++) {
		result += chars.charAt(randomValues[i] % chars.length);
	}

	return result;
};

export const hashApiKey = async (apiKey: string): Promise<string> => {
	const encoder = new TextEncoder();
	const data = encoder.encode(apiKey);
	const hashBuffer = await crypto.subtle.digest("SHA-256", data);
	const hashArray = Array.from(new Uint8Array(hashBuffer));
	return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
};

export const validateApiKeyFormat = (apiKey: string): boolean => {
	if (!apiKey || typeof apiKey !== "string") {
		return false;
	}

	if (apiKey.length < API_KEY_MIN_LENGTH) {
		return false;
	}

	return API_KEY_PATTERN.test(apiKey);
};

export const storeApiKey = async (apiKey: string): Promise<void> => {
	if (!validateApiKeyFormat(apiKey)) {
		throw new Error("Invalid API key format");
	}

	const hash = await hashApiKey(apiKey);
	const data: ApiKeyData = {
		key: apiKey,
		hash,
		createdAt: Date.now(),
	};

	const jsonString = JSON.stringify(data);
	const encrypted = xorEncrypt(jsonString, ENCRYPTION_KEY);

	try {
		localStorage.setItem(API_KEY_STORAGE_KEY, encrypted);
	} catch (e) {
		throw new Error(
			`Failed to store API key: ${e instanceof Error ? e.message : "Unknown error"}`,
		);
	}
};

export const getStoredApiKey = (): string | null => {
	try {
		const encrypted = localStorage.getItem(API_KEY_STORAGE_KEY);
		if (!encrypted) {
			return null;
		}

		const decrypted = xorDecrypt(encrypted, ENCRYPTION_KEY);
		if (!decrypted) {
			return null;
		}

		const data = JSON.parse(decrypted) as ApiKeyData;

		if (!data.key || !validateApiKeyFormat(data.key)) {
			clearApiKey();
			return null;
		}

		return data.key;
	} catch {
		clearApiKey();
		return null;
	}
};

export const clearApiKey = (): void => {
	try {
		localStorage.removeItem(API_KEY_STORAGE_KEY);
	} catch {
		// Ignore errors when clearing
	}
};

export const verifyApiKey = async (
	apiKey: string,
	expectedHash: string,
): Promise<boolean> => {
	if (!validateApiKeyFormat(apiKey)) {
		return false;
	}

	const hash = await hashApiKey(apiKey);
	return hash === expectedHash;
};

export { API_KEY_MIN_LENGTH, API_KEY_PATTERN };
