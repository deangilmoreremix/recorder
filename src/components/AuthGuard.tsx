import type { ReactNode } from "react";
import { ApiKeyDialog } from "./ApiKeyDialog";
import { Spinner } from "./Spinner";
import { useAuth } from "../hooks/useAuth";

interface AuthGuardProps {
	children: ReactNode;
}

export const AuthGuard: React.FC<AuthGuardProps> = ({ children }) => {
	const { authState, login } = useAuth();

	if (authState.isLoading) {
		return (
			<div className="flex items-center justify-center min-h-screen">
				<Spinner />
			</div>
		);
	}

	if (!authState.isAuthenticated) {
		return (
			<ApiKeyDialog
				open={true}
				onSuccess={() => {
					// Dialog will close automatically when authState updates
				}}
				onError={(error) => {
					console.error("Auth error:", error);
				}}
			/>
		);
	}

	return <>{children}</>;
};
