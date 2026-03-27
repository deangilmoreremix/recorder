import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import type { ReactNode } from "react";
import type {
	AuthContextType,
	AuthState,
	AuthStatus,
} from "../types/auth";
import {
	clearApiKey,
	getStoredApiKey,
	storeApiKey,
	validateApiKeyFormat,
} from "../lib/auth";
import { validateApiKey } from "../lib/api";

const AuthContext = createContext<AuthContextType | null>(null);

const initialAuthState: AuthState = {
	isAuthenticated: false,
	isLoading: true,
	error: null,
};

interface AuthProviderProps {
	children: ReactNode;
}

export const AuthProvider = ({ children }: AuthProviderProps) => {
	const [authState, setAuthState] = useState<AuthState>(initialAuthState);
	const [apiKey, setApiKey] = useState<string | null>(null);
	const [status, setStatus] = useState<AuthStatus>("idle");

	useEffect(() => {
		const checkAuth = async () => {
			setStatus("loading");
			const storedKey = getStoredApiKey();

			if (storedKey) {
				setApiKey(storedKey);
				setAuthState({
					isAuthenticated: true,
					isLoading: false,
					error: null,
				});
				setStatus("authenticated");
			} else {
				setAuthState({
					isAuthenticated: false,
					isLoading: false,
					error: null,
				});
				setStatus("unauthenticated");
			}
		};

		void checkAuth();
	}, []);

	const login = useCallback(async (newApiKey: string): Promise<boolean> => {
		setStatus("loading");
		setAuthState((prev) => ({ ...prev, isLoading: true, error: null }));

		if (!validateApiKeyFormat(newApiKey)) {
			setAuthState({
				isAuthenticated: false,
				isLoading: false,
				error: "Invalid API key format",
			});
			setStatus("error");
			return false;
		}

		try {
			const isValid = await validateApiKey(newApiKey);

			if (isValid) {
				await storeApiKey(newApiKey);
				setApiKey(newApiKey);
				setAuthState({
					isAuthenticated: true,
					isLoading: false,
					error: null,
				});
				setStatus("authenticated");
				return true;
			}

			setAuthState({
				isAuthenticated: false,
				isLoading: false,
				error: "Invalid API key",
			});
			setStatus("error");
			return false;
		} catch (error) {
			const errorMessage =
				error instanceof Error ? error.message : "Login failed";
			setAuthState({
				isAuthenticated: false,
				isLoading: false,
				error: errorMessage,
			});
			setStatus("error");
			return false;
		}
	}, []);

	const logout = useCallback(() => {
		clearApiKey();
		setApiKey(null);
		setAuthState({
			isAuthenticated: false,
			isLoading: false,
			error: null,
		});
		setStatus("unauthenticated");

		const currentPath = window.location.pathname;
		if (currentPath !== "/login") {
			window.location.href = "/login";
		}
	}, []);

	const validateKey = useCallback((key: string): boolean => {
		return validateApiKeyFormat(key);
	}, []);

	const contextValue = useMemo(
		() => ({
			authState,
			apiKey,
			login,
			logout,
			validateKey,
		}),
		[authState, apiKey, login, logout, validateKey],
	);

	return (
		<AuthContext.Provider value={contextValue}>
			{children}
		</AuthContext.Provider>
	);
};

export const useAuth = (): AuthContextType => {
	const context = useContext(AuthContext);
	if (!context) {
		throw new Error("useAuth must be used within an AuthProvider");
	}
	return context;
};

export { AuthContext };
