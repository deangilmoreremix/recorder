import type { ChangeEvent } from "react";
import React, { useCallback, useMemo, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { cn } from "../helpers/utils";

interface ApiKeyDialogProps {
  open: boolean;
  onSuccess: () => void;
  onError?: (error: string) => void;
}

export const ApiKeyDialog: React.FC<ApiKeyDialogProps> = ({
  open,
  onSuccess,
  onError,
}) => {
  const [apiKey, setApiKey] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setApiKey(event.target.value);
    if (error) {
      setError(null);
    }
  };

  const validateApiKey = (key: string): string | null => {
    if (key.length === 0) {
      return "API key is required.";
    }
    if (key.length < 8) {
      return "API key must be at least 8 characters long.";
    }
    return null;
  };

  const validationError = useMemo(() => {
    if (apiKey.length === 0) {
      return null;
    }
    return validateApiKey(apiKey);
  }, [apiKey]);

  const disabled = useMemo(() => {
    return apiKey.length === 0 || isLoading;
  }, [apiKey.length, isLoading]);

  const handleSubmit = useCallback(async () => {
    const validationResult = validateApiKey(apiKey);
    if (validationResult) {
      setError(validationResult);
      onError?.(validationResult);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      // Store the API key (in a real app, this might involve encryption or secure storage)
      localStorage.setItem("apiKey", apiKey);

      // Simulate API validation delay
      await new Promise((resolve) => setTimeout(resolve, 500));

      setApiKey("");
      onSuccess();
    } catch (e) {
      const errorMessage = (e as Error).message || "Failed to validate API key.";
      setError(errorMessage);
      onError?.(errorMessage);
    } finally {
      setIsLoading(false);
    }
  }, [apiKey, onSuccess, onError]);

  const toggleShowPassword = useCallback(() => {
    setShowPassword((prev) => !prev);
  }, []);

  return (
    <Dialog open={open}>
      <DialogContent
        className="sm:max-w-[460px]"
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Enter API Key</DialogTitle>
          <DialogDescription>
            Please enter your API key to access the platform. This key is required
            to authenticate your requests and will be securely stored for future
            sessions.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="api-key" className="text-right">
              API Key
            </Label>
            <div className="col-span-3 relative">
              <Input
                id="api-key"
                type={showPassword ? "text" : "password"}
                placeholder="Enter your API key..."
                value={apiKey}
                className="pr-10"
                onChange={handleChange}
                disabled={isLoading}
              />
              <button
                type="button"
                onClick={toggleShowPassword}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors focus:outline-none"
                tabIndex={-1}
                aria-label={showPassword ? "Hide API key" : "Show API key"}
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
            <Label
              className={cn(
                "col-start-2 col-end-5 text-red-600",
                !error && !validationError && "invisible"
              )}
            >
              {error || validationError || "\u00A0"}
            </Label>
          </div>
        </div>
        <DialogFooter>
          <Button
            type="submit"
            disabled={disabled}
            onClick={handleSubmit}
            className="min-w-[120px]"
          >
            {isLoading ? (
              <span className="flex items-center gap-2">
                <svg
                  className="animate-spin h-4 w-4"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                Validating...
              </span>
            ) : (
              "Submit"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
