import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useAuth } from "@/hooks/use-auth";
import styles from "./index.module.css";

type AuthMode = "enter" | "create";

type LocationState = {
  from?: string;
};

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isReady, isAuthenticated, loginWithKey, createLoginKey } = useAuth();

  const [mode, setMode] = useState<AuthMode>("enter");
  const [keyInput, setKeyInput] = useState("");
  const [generatedKey, setGeneratedKey] = useState("");
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const redirectTarget = useMemo(() => {
    const state = location.state as LocationState | null;
    if (state?.from && state.from.startsWith("/")) {
      return state.from;
    }
    return "/";
  }, [location.state]);

  useEffect(() => {
    if (!isReady) return;
    if (isAuthenticated) {
      navigate(redirectTarget, { replace: true });
    }
  }, [isReady, isAuthenticated, navigate, redirectTarget]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setCopied(false);

    if (mode === "create" && generatedKey && !hasSavedKey) {
      setError("Please confirm you saved your key before continuing.");
      return;
    }

    setIsSubmitting(true);
    let result;
    if (mode === "create" && !generatedKey) {
      result = await createLoginKey();
      if (result.ok) {
        setGeneratedKey(result.key);
        setKeyInput(result.key);
        setHasSavedKey(false);
      }
      setIsSubmitting(false);
      if (!result.ok) {
        setError(result.message);
      }
      return;
    }

    const keyToUse = mode === "enter" ? keyInput : generatedKey;
    result = await loginWithKey(keyToUse);
    setIsSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    navigate(redirectTarget, { replace: true });
  };

  const copyGeneratedKey = async () => {
    if (!generatedKey) return;
    try {
      await navigator.clipboard.writeText(generatedKey);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={styles.viewport}>
      <div className={styles.card}>
        <div className={styles.head}>
          <Link to="/" className={styles.brand}>
            <div className={styles.brandMark}>
              <span className={styles.brandLetter}>L</span>
            </div>
            <span className={styles.brandText}>LifeSync</span>
          </Link>
          <div className={styles.headText}>
            <h1 className={styles.title}>
              {mode === "enter"
                ? "Welcome back"
                : generatedKey
                  ? "Save your key"
                  : "Encrypted, local, yours forever"}
            </h1>
            <p className={styles.subtitle}>
              {mode === "enter"
                ? "Enter your key to access your vault."
                : generatedKey
                  ? "This key unlocks your vault. If you lose it, there is no recovery."
                  : "Create a unique key to unlock your LifeSync vault."}
            </p>
          </div>
        </div>

        <div className={`grid grid-cols-2 ${styles.modeGrid}`}>
          <Button
            type="button"
            variant={mode === "create" ? "default" : "outline"}
            onClick={() => {
              setMode("create");
              setError(null);
            }}
          >
            I am new here
          </Button>
          <Button
            type="button"
            variant={mode === "enter" ? "default" : "outline"}
            onClick={() => {
              setMode("enter");
              setError(null);
            }}
          >
            I already have a Key
          </Button>
        </div>

        <form className={styles.form} onSubmit={submit}>
          {mode === "enter" && (
            <div className={styles.fieldLabel}>
              Key
              <Input
                type="password"
                showPasswordToggle
                autoComplete="current-password"
                value={keyInput}
                onChange={(event) => setKeyInput(event.target.value)}
                placeholder="LSK1 XXXX XXXX XXXX XXXX XXXX XXXX XXXX XXXX"
                helperText="Spaces or hyphens both work. This only unlocks vaults already known by this app install."
                required
              />
            </div>
          )}

          {mode === "create" && generatedKey && (
            <>
              <div className={styles.generatedKeyWrap}>
                <label htmlFor="generated-key" className={styles.keyLabel}>Your key</label>
                <Input
                  id="generated-key"
                  type="text"
                  value={generatedKey}
                  readOnly
                  className={styles.generatedKeyInput}
                />
                <div className={styles.keyActions}>
                  <Button type="button" variant="outline" onClick={copyGeneratedKey}>
                    {copied ? "Copied" : "Copy key"}
                  </Button>
                </div>
              </div>

              <label className={styles.confirmRow}>
                <input
                  type="checkbox"
                  checked={hasSavedKey}
                  onChange={(event) => setHasSavedKey(event.target.checked)}
                />
                <span>I saved this key in a safe place.</span>
              </label>
            </>
          )}

          {error && (
            <div className={styles.errorBox}>
              {error}
            </div>
          )}

          <Button type="submit" className={styles.submitButton} disabled={isSubmitting || !isReady}>
            {isSubmitting
              ? "Processing..."
              : mode === "create" && !generatedKey
                ? "Generate my Key"
                : "Enter my Vault"}
          </Button>
        </form>
      </div>
    </div>
  );
}
