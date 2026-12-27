import { useId, useRef } from "react";
export function ThemedSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string; disabled?: boolean }>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDetailsElement>(null);
  return (
    <details
      className="themed-select"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          ref.current?.removeAttribute("open");
          ref.current?.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-controls={id}>
        <span className="select-label">{label}</span>
        <strong>
          {options.find((option) => option.value === value)?.label ?? "Choose"}
        </strong>
        <span aria-hidden="true">⌄</span>
      </summary>
      <div
        id={id}
        role="radiogroup"
        aria-label={label}
        className="themed-options"
      >
        {options.map((option, index) => (
          <button
            type="button"
            key={option.value}
            role="radio"
            aria-checked={option.value === value}
            disabled={option.disabled}
            onKeyDown={(event) => {
              if (
                ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(
                  event.key,
                )
              ) {
                event.preventDefault();
                const buttons = [
                  ...ref.current!.querySelectorAll<HTMLButtonElement>(
                    "button:not(:disabled)",
                  ),
                ];
                const current = buttons.indexOf(event.currentTarget);
                buttons[
                  (current +
                    (["ArrowUp", "ArrowLeft"].includes(event.key)
                      ? buttons.length - 1
                      : 1)) %
                    buttons.length
                ]?.focus();
              }
            }}
            onClick={() => {
              onChange(option.value);
              ref.current?.removeAttribute("open");
              ref.current?.querySelector("summary")?.focus();
            }}
          >
            {option.value === value ? "●" : "○"} {option.label}
          </button>
        ))}
      </div>
    </details>
  );
}
