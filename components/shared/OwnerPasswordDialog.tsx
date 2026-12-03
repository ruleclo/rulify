"use client";

import React, { useState } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/shared/Button";
import { Modal } from "@/components/shared/Modal";
import type { ActionResult } from "@/lib/types";

export function OwnerPasswordDialog<T>({
  open,
  onClose,
  onVerified,
  verify,
  title,
  description = "Enter the Dashboard and Analytics owner password.",
}: {
  open: boolean;
  onClose: () => void;
  onVerified: (data: T) => void;
  verify: (password: string) => Promise<ActionResult<T>>;
  title: string;
  description?: string;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setPassword("");
    setError(null);
    onClose();
  }

  async function submit() {
    if (!password.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await verify(password);
      if (!result.ok) {
        setPassword("");
        setError(result.message);
        return;
      }
      onVerified(result.data);
      close();
    } catch (err) {
      console.error("Could not verify the owner password", err);
      setError(navigator.onLine ? "Something went wrong. Please try again." : "You're offline. Reconnect and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      description={description}
      icon={KeyRound}
      size="sm"
      busy={busy}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy} className="flex-1">Cancel</Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!password.trim()} className="flex-1">
            {busy ? "Checking…" : "Reveal"}
          </Button>
        </>
      }
    >
      <form
        className="space-y-2 p-5 sm:p-6"
        onSubmit={event => {
          event.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="owner-password-reveal" className="text-xs font-semibold text-muted-foreground">Owner password</label>
        <input
          id="owner-password-reveal"
          data-autofocus
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={event => {
            setPassword(event.target.value);
            setError(null);
          }}
          className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
        />
        {error && <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}
      </form>
    </Modal>
  );
}
