import { Star } from "../icons";
import { useState } from "react";

interface RatingStarsProps {
  value: number;
  label: string;
  className: string;
  size?: number;
  onChange: (value: number) => void;
}

export function RatingStars({ value, label, className, size = 19, onChange }: RatingStarsProps) {
  const [hoveredValue, setHoveredValue] = useState(0);
  const highlightedValue = hoveredValue || value;

  return (
    <div className={`rating-stars ${className}`} role="group" aria-label={label} onMouseLeave={() => setHoveredValue(0)}>
      {[1, 2, 3, 4, 5].map((rating) => (
        <button
          className={`rating-stars__star${rating <= highlightedValue ? " is-highlighted" : ""}`}
          key={rating}
          type="button"
          aria-label={`Set rating to ${rating} stars`}
          aria-pressed={value >= rating}
          onMouseEnter={() => setHoveredValue(rating)}
          onFocus={() => setHoveredValue(rating)}
          onBlur={() => setHoveredValue(0)}
          onClick={() => onChange(rating)}
        >
          <Star size={size} fill={rating <= highlightedValue ? "currentColor" : "none"} />
        </button>
      ))}
    </div>
  );
}
