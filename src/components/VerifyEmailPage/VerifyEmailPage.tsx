import { useParams, useNavigate } from "react-router";
import { verifyEmailAPI } from "../../api/userAPI";
import { toast } from "react-toastify";
import { useEffect, useState } from "react";
import { Button, SnackbarContainer } from "../ui";
import { AuthCard, AuthStatus } from "../LoginPage/AuthCard";

const VerifyEmailPage = () => {
  const token = useParams().token!;
  const navigate = useNavigate();
  const [status, setStatus] = useState<"pending" | "success" | "error">(
    "pending"
  );

  const verifyEmail = async () => {
    try {
      await toast.promise(verifyEmailAPI(token), {
        pending: "Verifying email...",
        success: "Email Verified",
        error: "Error verifying email",
      });
      setStatus("success");

      setTimeout(() => {
        window.location.assign("/");
      }, 1500);
    } catch (e) {
      setStatus("error");
      console.log("Error verifying email", e);
    }
  };

  useEffect(() => {
    verifyEmail();
  }, []);

  return (
    <>
      <AuthCard
        title="Verify email"
        subtitle="Confirming your email address for myDrive"
        loading={status === "pending"}
      >
        {status === "pending" && (
          <AuthStatus
            tone="pending"
            pending
            title="Verifying your email..."
            text="This only takes a moment."
          />
        )}
        {status === "success" && (
          <AuthStatus
            tone="success"
            icon="check-circle"
            title="Email verified"
            text="Thanks, your email address is confirmed. Taking you back to sign in."
          >
            <Button onClick={() => window.location.assign("/")}>
              Continue to sign in
            </Button>
          </AuthStatus>
        )}
        {status === "error" && (
          <AuthStatus
            tone="error"
            icon="error"
            title="We could not verify your email"
            text="This verification link is invalid or has expired. Sign in and resend the verification email from Settings."
          >
            <Button onClick={() => navigate("/")}>Back to sign in</Button>
          </AuthStatus>
        )}
      </AuthCard>
      <SnackbarContainer />
    </>
  );
};

export default VerifyEmailPage;
