import { useState } from "react";
import { LogOut } from "lucide-react";
import { Button } from "./ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "./ui/dialog";
import { useAuth } from "../hooks/useAuth";

export const LogoutButton: React.FC = () => {
	const { logout } = useAuth();
	const [showConfirmDialog, setShowConfirmDialog] = useState(false);

	const handleLogout = () => {
		setShowConfirmDialog(false);
		logout();
	};

	return (
		<>
			<Button
				variant="outline"
				size="sm"
				onClick={() => setShowConfirmDialog(true)}
				className="gap-2"
			>
				<LogOut className="h-4 w-4" />
				Logout
			</Button>

			<Dialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
				<DialogContent className="sm:max-w-[425px]">
					<DialogHeader>
						<DialogTitle>Confirm Logout</DialogTitle>
						<DialogDescription>
							Are you sure you want to logout? You will need to enter your API
							key again to access the application.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							variant="outline"
							onClick={() => setShowConfirmDialog(false)}
						>
							Cancel
						</Button>
						<Button variant="destructive" onClick={handleLogout}>
							Logout
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
};
