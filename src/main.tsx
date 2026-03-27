import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DevicePermission } from "./DevicePermission";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { ApiKeyDialog } from "./components/ApiKeyDialog";
import "./index.css";

const AuthenticatedApp: React.FC = () => {
	const { authState, login } = useAuth();

	const handleAuthSuccess = React.useCallback(async (apiKey: string) => {
		await login(apiKey);
	}, [login]);

	return (
		<>
			<ApiKeyDialog
				open={!authState.isAuthenticated && !authState.isLoading}
				onSuccess={handleAuthSuccess}
			/>
			<App />
		</>
	);
};

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
	<React.StrictMode>
		<AuthProvider>
			<DevicePermission>
				<AuthenticatedApp />
			</DevicePermission>
		</AuthProvider>
	</React.StrictMode>,
);
