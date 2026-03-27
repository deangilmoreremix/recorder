export interface AuthState {
	isAuthenticated: boolean;
	isLoading: boolean;
	error: string | null;
}

export interface ApiKeyData {
	key: string;
	hash: string;
	createdAt: number;
}

export interface AuthContextType {
	authState: AuthState;
	apiKey: string | null;
	login: (apiKey: string) => Promise<boolean>;
	logout: () => void;
	validateKey: (apiKey: string) => boolean;
}

export interface ApiError {
	message: string;
	status: number;
	code: string;
}

export type AuthStatus = "idle" | "loading" | "authenticated" | "unauthenticated" | "error";
