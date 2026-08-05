import type { ButtonHTMLAttributes, ReactNode } from "react";
import { forwardRef } from "react";

type TooltipButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tooltip?: ReactNode;
  tooltipLabel?: string;
  tooltipClassName?: string;
  children: ReactNode;
};

export const TooltipButton = forwardRef<HTMLButtonElement, TooltipButtonProps>(({
  tooltip,
  tooltipLabel,
  tooltipClassName,
  title,
  "aria-label": ariaLabel,
  children,
  className,
  ...rest
}, ref) => {
  const resolvedTooltip = tooltip ?? ariaLabel ?? title;
  const resolvedTooltipLabel = tooltipLabel ??
    (typeof tooltip === "string" || typeof tooltip === "number" ? String(tooltip) : undefined) ??
    ariaLabel ??
    title;
  const finalTitle = title ?? resolvedTooltipLabel;
  const finalAriaLabel = ariaLabel ?? resolvedTooltipLabel ?? "按钮";
  const tooltipClasses = [
    "pointer-events-none absolute left-1/2 top-full z-[30001] mt-2 w-max max-w-[min(360px,calc(100vw-2rem))] -translate-x-1/2 whitespace-normal break-words rounded-xl border border-black/10 bg-[rgba(20,24,31,0.96)] px-2.5 py-1.5 text-[11px] font-medium text-white opacity-0 shadow-[0_12px_24px_rgba(15,23,42,0.28)] transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100",
    tooltipClassName,
  ].filter(Boolean).join(" ");

  if (!resolvedTooltip) {
    return (
      <button
        ref={ref}
        title={finalTitle}
        aria-label={finalAriaLabel}
        className={className}
        {...rest}
      >
        {children}
      </button>
    );
  }

  return (
    <span className="group relative z-[20000] inline-flex hover:z-[30000] focus-within:z-[30000]">
      <button
        ref={ref}
        title={finalTitle}
        aria-label={finalAriaLabel}
        className={className}
        {...rest}
      >
        {children}
      </button>
      <span
        className={tooltipClasses}
        role="tooltip"
      >
        {resolvedTooltip}
      </span>
    </span>
  );
});

TooltipButton.displayName = "TooltipButton";
