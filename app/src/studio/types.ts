export type Hex = string;

export interface TitleStyle {
  font: string;
  color: Hex;
  color2: Hex | null;
  stroke_color: Hex;
  stroke: number;
  shadow: "none" | "soft" | "hard" | "glow";
  shadow_color: Hex;
  box: "none" | "solid" | "rounded";
  box_color: Hex;
  box_opacity: number;
  uppercase: boolean;
  size: "S" | "M" | "L" | "XL";
  max_lines: number;
  animation: "none" | "fade" | "pop" | "slide";
}

export interface SubsStyle {
  enabled: boolean;
  font: string;
  size: number;
  color: Hex;
  highlight: Hex;
  stroke_color: Hex;
  stroke: number;
  shadow: number;
  uppercase: boolean;
  words_per_line: number;
  position: "low" | "middle" | "high";
  animation: "none" | "pop";
}

export interface Style {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  title: TitleStyle;
  subs: SubsStyle;
  progress_bar: boolean;
  progress_color: Hex;
}

export interface FontInfo {
  id: string;
  family: string;
  label: string;
  builtin: boolean;
}

export interface Banner {
  id: number;
  name: string;
  kind: "image" | "gif" | "video";
  width: number;
  height: number;
  duration_s: number | null;
  has_alpha: boolean;
  created_at: string;
}
