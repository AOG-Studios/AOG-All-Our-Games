import type { SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "fill" | "height" | "viewBox" | "width"> & {
  fill?: string;
  size?: number | string;
};

const spriteUrl = new URL("./assets/icons/phosphor.svg", import.meta.url).href;

function createIcon(name: string, overlay?: string) {
  function Icon({ size = 24, fill, ...props }: IconProps) {
    const family = fill === "currentColor" ? "fill" : "bold";
    const ariaHidden = props["aria-hidden"] ?? (props["aria-label"] ? undefined : true);

    return (
      <svg
        {...props}
        aria-hidden={ariaHidden}
        focusable="false"
        width={size}
        height={size}
        viewBox="0 0 256 256"
        fill="currentColor"
      >
        <use href={`${spriteUrl}#${family}-${name}`} />
        {overlay && <use href={`${spriteUrl}#bold-${overlay}`} x="144" y="144" width="100" height="100" />}
      </svg>
    );
  }

  Icon.displayName = `AppIcon(${name})`;
  return Icon;
}

function createBrandIcon(name: "steam" | "epicgames") {
  function BrandIcon({ size = 24, ...props }: IconProps) {
    const ariaHidden = props["aria-hidden"] ?? (props["aria-label"] ? undefined : true);

    return (
      <svg
        {...props}
        aria-hidden={ariaHidden}
        focusable="false"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
      >
        <use href={`${spriteUrl}#brand-${name}`} />
      </svg>
    );
  }

  BrandIcon.displayName = `BrandIcon(${name})`;
  return BrandIcon;
}

export const SteamLogo = createBrandIcon("steam");
export const EpicLogo = createBrandIcon("epicgames");
export const ArrowLeft = createIcon("arrow-left");
export const ArrowRight = createIcon("arrow-right");
export const Bell = createIcon("bell");
export const Bookmark = createIcon("bookmark-simple");
export const CalendarDays = createIcon("calendar-dots");
export const Check = createIcon("check");
export const ChevronDown = createIcon("caret-down");
export const ChevronLeft = createIcon("caret-left");
export const ChevronRight = createIcon("caret-right");
export const Clock3 = createIcon("clock");
export const Copy = createIcon("copy");
export const Download = createIcon("download-simple");
export const ExternalLink = createIcon("arrow-square-out");
export const Filter = createIcon("funnel");
export const Gamepad2 = createIcon("game-controller");
export const Grid2X2 = createIcon("squares-four");
export const History = createIcon("clock-counter-clockwise");
export const ImagePlus = createIcon("image", "plus");
export const LayoutGrid = createIcon("squares-four");
export const LibraryBig = createIcon("books");
export const Link2 = createIcon("link");
export const List = createIcon("list-bullets");
export const LoaderCircle = createIcon("circle-notch");
export const Minus = createIcon("minus");
export const Monitor = createIcon("monitor");
export const PanelsTopLeft = createIcon("layout");
export const Play = createIcon("play");
export const Plus = createIcon("plus");
export const RefreshCw = createIcon("arrows-clockwise");
export const Search = createIcon("magnifying-glass");
export const Settings2 = createIcon("gear-six");
export const ShoppingBag = createIcon("shopping-bag");
export const SlidersHorizontal = createIcon("sliders-horizontal");
export const Square = createIcon("square");
export const Star = createIcon("star");
export const Tag = createIcon("tag");
export const Trophy = createIcon("trophy");
export const X = createIcon("x");
