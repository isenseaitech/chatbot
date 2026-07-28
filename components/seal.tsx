import { cn } from "@/lib/utils";

/**
 * The engraved seal — a coin/wax-seal mark in ink navy with a single gold
 * hairline ring and a serif monogram. The product's signature; used for the
 * brand lockup, the assistant's avatar, and the voice orb.
 */
export function Seal({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground",
        className
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="absolute rounded-full border border-gold/60"
        style={{ inset: Math.max(2, size * 0.09) }}
      />
      <span
        className="font-serif font-semibold leading-none"
        style={{ fontSize: size * 0.44 }}
      >
        U
      </span>
    </span>
  );
}
