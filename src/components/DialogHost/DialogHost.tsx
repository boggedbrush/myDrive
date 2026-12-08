/**
 * DialogHost - promise-based confirm / prompt dialogs built on the shared
 * Dialog primitive. Each call mounts its own React root into a throw-away
 * DOM node (lazily, on first use) and unmounts it once the dialog settles,
 * so callers anywhere in the app can simply `await` the result.
 *
 *   const ok = await confirmDialog({ title: "Delete forever?", text: "...", confirmLabel: "Delete forever" });
 *   const name = await promptDialog({ title: "Rename", label: "Name", value: "a.txt", selectBaseName: true });
 *
 * confirmDialog resolves true when confirmed, undefined otherwise.
 * promptDialog resolves the entered string, undefined when cancelled.
 */
import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, Dialog, TextField } from "../ui";

export interface ConfirmOptions {
  title: ReactNode;
  text?: ReactNode;
  confirmLabel?: string;
  hideCancel?: boolean;
}

export interface PromptOptions {
  title: ReactNode;
  label: string;
  value?: string;
  confirmLabel?: string;
  /** Select only the part before the last dot (file rename). */
  selectBaseName?: boolean;
  /** Return an error message to block submit. */
  validate?: (value: string) => string | undefined;
  /** Transform the value before resolving (e.g. trim). */
  transform?: (value: string) => string;
}

const ConfirmDialog = ({
  options,
  onDone,
}: {
  options: ConfirmOptions;
  onDone: (result: boolean) => void;
}) => {
  const confirmRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onClose={() => onDone(false)}
      title={options.title}
      description={options.text}
      initialFocusRef={confirmRef}
      actions={
        <>
          {!options.hideCancel && (
            <Button variant="text" onClick={() => onDone(false)}>
              Cancel
            </Button>
          )}
          <Button variant="filled" ref={confirmRef} onClick={() => onDone(true)}>
            {options.confirmLabel || "OK"}
          </Button>
        </>
      }
    />
  );
};

const PromptDialog = ({
  options,
  onDone,
}: {
  options: PromptOptions;
  onDone: (result: string | undefined) => void;
}) => {
  const [value, setValue] = useState(options.value ?? "");
  const [error, setError] = useState<string | undefined>();
  const inputRef = useRef<HTMLInputElement>(null);
  const formId = useRef(`dialog-host-form-${Math.random().toString(36).slice(2)}`);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const frame = requestAnimationFrame(() => {
      input.focus();
      const text = input.value;
      const dot = text.lastIndexOf(".");
      if (options.selectBaseName && dot > 0) input.setSelectionRange(0, dot);
      else input.select();
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const final = options.transform ? options.transform(value) : value;
    const message =
      options.validate?.(final) ?? (!final ? "Enter a name" : undefined);
    if (message) {
      setError(message);
      return;
    }
    onDone(final);
  };

  return (
    <Dialog
      open
      onClose={() => onDone(undefined)}
      title={options.title}
      initialFocusRef={inputRef}
      actions={
        <>
          <Button variant="text" onClick={() => onDone(undefined)}>
            Cancel
          </Button>
          <Button variant="filled" type="submit" form={formId.current}>
            {options.confirmLabel || "OK"}
          </Button>
        </>
      }
    >
      <form id={formId.current} onSubmit={submit} noValidate>
        <TextField
          ref={inputRef}
          label={options.label}
          value={value}
          error={error}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(undefined);
          }}
        />
      </form>
    </Dialog>
  );
};

const mount = <T,>(
  render: (done: (result: T) => void) => ReactNode
): Promise<T> =>
  new Promise<T>((resolve) => {
    const host = document.createElement("div");
    host.className = "dialog-host";
    document.body.appendChild(host);
    const root = createRoot(host);
    let settled = false;
    const done = (result: T) => {
      if (settled) return;
      settled = true;
      resolve(result);
      // Unmount after the current event so focus restore can run.
      setTimeout(() => {
        root.unmount();
        host.remove();
      }, 0);
    };
    root.render(render(done));
  });

export const confirmDialog = async (options: ConfirmOptions) => {
  const ok = await mount<boolean>((done) => (
    <ConfirmDialog options={options} onDone={done} />
  ));
  return ok ? (true as const) : undefined;
};

export const promptDialog = (options: PromptOptions) =>
  mount<string | undefined>((done) => (
    <PromptDialog options={options} onDone={done} />
  ));
