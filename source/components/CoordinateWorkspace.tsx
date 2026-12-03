"use client";

import {
  Fragment,
  ReactNode,
  createElement,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
} from "react";
import {
  AngleObject,
  CircleObject,
  COLORS,
  FunctionObject,
  MathObject,
  Point,
  PointObject,
  PointShape,
  PolygonObject,
  SegmentObject,
  SketchObject,
  SliderObject,
  StrokeStyle,
  TextObject,
  Tool,
  Viewport,
  angleDegrees,
  circumcircle,
  polygonInteriorAngle,
  pointOnCircle,
  inFunctionDomain,
  distance,
  midpoint,
  nextPointName,
  polygonArea,
  polygonPerimeter,
  round,
  slope,
  uid,
} from "../lib/geometry";
import { findIntersections } from "../lib/intersections";
import { parseEquation, renameMathVariable } from "../lib/expressions";
import { createGeometryResolver } from "../lib/resolveGeometry";
import { beautifySketch } from "../lib/sketch";
import { GraphInterpolation, graphThroughPoints } from "../lib/pointGraph";
import { SCENE_EXTENSION, parseScene, sceneFileName, serializeScene } from "../lib/sceneFile";

type MathKeyboardElement = HTMLElement & {
  value: string;
  getValue: (format: string) => string;
  focus: () => void;
};
type Mode =
  | "coordinates"
  | "shapes"
  | "measurement"
  | "linear"
  | "graphs"
  | "advanced";
type FunctionKind = "linear" | "quadratic" | "general";
type ConstructionPoint = Point & {
  pointId?: string;
  dependency?: PointObject["dependency"];
  name?: string;
  functionId?: string;
};
type LinearReference = {
  sourceId?: string;
  sourceAId?: string;
  sourceBId?: string;
  name: string;
  a: Point;
  b: Point;
};
type LabelHitbox = {
  objectId: string;
  key: string;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  width: number;
  height: number;
};
type IntersectionCandidate = Point & { sourceIds: [string, string] };
type CropRect = { x: number; y: number; w: number; h: number };
type CropDrag = { mode: "new" | "move" | "nw" | "ne" | "sw" | "se"; sx: number; sy: number; start: CropRect | null };
type TextHitbox = {
  objectId: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

const projectToSketch = (points: Point[], target: Point, xScale: number, yScale: number) => {
  let best: { point: Point; segment: number; t: number; distance: number } | null = null;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i], b = points[i + 1];
    const dx = (b.x - a.x) / xScale, dy = (b.y - a.y) / yScale;
    const denominator = dx * dx + dy * dy;
    if (!denominator) continue;
    const t = Math.max(0, Math.min(1, (((target.x - a.x) / xScale) * dx + ((target.y - a.y) / yScale) * dy) / denominator));
    const point = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    const distance = Math.hypot((target.x - point.x) / xScale, (target.y - point.y) / yScale);
    if (!best || distance < best.distance) best = { point, segment: i, t, distance };
  }
  return best;
};

const MODES: Record<
  Mode,
  { label: string; description: string; grade: string }
> = {
  coordinates: {
    label: "נקודות ומערכת צירים",
    description: "יצירת נקודות, הזנת שיעורים, הזזה וקווי עזר לצירים",
    grade: "מתאים בעיקר לחטיבת הביניים",
  },
  shapes: {
    label: "קטעים וצורות",
    description: "נקודות, קטעים, ישרים ומצולעים",
    grade: "מתאים בעיקר לחטיבת הביניים",
  },
  measurement: {
    label: "מדידה וגאומטריה",
    description: "אורכים, זוויות, היקף, שטח ובניות גאומטריות",
    grade: "מתאים בעיקר לכיתות ח׳–י׳",
  },
  linear: {
    label: "ישרים ופונקציה קווית",
    description: "שיפוע, ישרים, חיתוכים ופונקציות מהצורה y=mx+b",
    grade: "מתאים בעיקר לכיתות ח׳–י׳",
  },
  graphs: {
    label: "פונקציות וגרפים",
    description: "פונקציות, פרבולות, תחומים, חיתוכים ומחוונים דינמיים",
    grade: "מתאים בעיקר לכיתות ט׳–י״א",
  },
  advanced: {
    label: "גיאומטריה אנליטית מתקדמת",
    description: "כלי גאומטריה, מעגלים, חיתוכים וחקירה אנליטית משולבת",
    grade: "מתאים בעיקר לכיתות י׳–י״ב",
  },
};

const MODE_SHAPE_TOOLS: Record<Mode, Tool[]> = {
  coordinates: ["point"],
  shapes: ["point", "segment", "line", "polygon"],
  measurement: [
    "point",
    "segment",
    "line",
    "polygon",
    "angle",
    "circle",
    "circleRadius",
    "circleThree",
  ],
  linear: [
    "point",
    "segment",
    "line",
    "polygon",
    "angle",
    "circle",
    "circleRadius",
    "circleThree",
  ],
  graphs: [
    "point",
    "segment",
    "line",
    "polygon",
    "angle",
    "circle",
    "circleRadius",
    "circleThree",
  ],
  advanced: [
    "point",
    "segment",
    "line",
    "angle",
    "polygon",
    "circle",
    "circleRadius",
    "circleThree",
  ],
};

const MODE_CONSTRUCTION_TOOLS: Record<Mode, Tool[]> = {
  coordinates: [],
  shapes: [],
  measurement: [
    "midpoint",
    "parallel",
    "perpendicular",
    "perpendicularBisector",
    "median",
    "angleBisector",
    "intersection",
  ],
  linear: [
    "midpoint",
    "parallel",
    "perpendicular",
    "perpendicularBisector",
    "median",
    "angleBisector",
    "intersection",
  ],
  graphs: [
    "midpoint",
    "parallel",
    "perpendicular",
    "perpendicularBisector",
    "median",
    "angleBisector",
    "intersection",
  ],
  advanced: [
    "midpoint",
    "parallel",
    "perpendicular",
    "perpendicularBisector",
    "median",
    "angleBisector",
    "intersection",
  ],
};

const MODE_DEFAULT_SECTIONS: Record<Mode, Record<string, boolean>> = {
  coordinates: { general: false, view: false, shapes: false, constructions: false, functions: false, sliders: false, transform: false },
  shapes: { general: false, view: false, shapes: false, constructions: false, functions: false, sliders: false, transform: false },
  measurement: { general: false, view: false, shapes: false, constructions: false, functions: false, sliders: false, transform: false },
  linear: { general: false, view: false, shapes: false, constructions: false, functions: false, sliders: false, transform: false },
  graphs: { general: false, view: false, shapes: false, constructions: false, functions: false, sliders: false, transform: false },
  advanced: { general: false, view: false, shapes: false, constructions: false, functions: false, sliders: false, transform: false },
};
const FUNCTION_COPY: Record<
  FunctionKind,
  { title: string; hint: string; example: string }
> = {
  linear: {
    title: "פונקציה קווית",
    hint: "למשל y=mx+b או y=2x+1",
    example: "y=2x+1",
  },
  quadratic: {
    title: "פונקציה ריבועית",
    hint: "למשל y=a*x^2+b",
    example: "y=x^2",
  },
  general: {
    title: "פונקציה כללית",
    hint: "אפשר להשתמש בשורש, מנה, ערך מוחלט וחזקות",
    example: "y=sqrt(x+2)",
  },
};
const TOOL_META: Record<Tool, { icon: string; label: string }> = {
  select: { icon: "↖", label: "בחירה" },
  pan: { icon: "✥", label: "הזזת מישור" },
  point: { icon: "●", label: "נקודה" },
  segment: { icon: "╱", label: "קטע" },
  line: { icon: "⟋", label: "ישר" },
  angle: { icon: "∠", label: "זווית" },
  polygon: { icon: "△", label: "מצולע" },
  circle: { icon: "○", label: "מעגל: מרכז ונקודה" },
  circleRadius: { icon: "⊙", label: "מעגל: מרכז ורדיוס" },
  circleThree: { icon: "◌", label: "מעגל דרך 3 נקודות" },
  midpoint: { icon: "◉", label: "נקודת אמצע" },
  parallel: { icon: "∥", label: "מקביל" },
  perpendicular: { icon: "⊥", label: "מאונך" },
  perpendicularBisector: { icon: "⊥̶", label: "אנך אמצעי" },
  median: { icon: "△̸", label: "תיכון במשולש" },
  angleBisector: { icon: "∠̸", label: "חוצה זווית" },
  intersection: { icon: "×", label: "נקודות חיתוך" },
  text: { icon: "T", label: "טקסט חופשי" },
  sketch: { icon: "〰", label: "שרטוט גרף חופשי" },
  pointGraph: { icon: "⤳", label: "גרף דרך נקודות" },
};
const SHAPE_ICON_FILES: Partial<Record<Tool, string>> = {
  point: "point.svg",
  segment: "segment.svg",
  line: "line.svg",
  polygon: "polygon.svg",
  angle: "angle.svg",
  circle: "circle_center_point.svg",
  circleRadius: "circle_center_radius.svg",
  circleThree: "circle_three_points.svg",
};
const ToolIcon = ({ tool }: { tool: Tool }) => {
  const paths: Partial<Record<Tool, React.ReactNode>> = {
    point: <circle cx="24" cy="24" r="5" fill="currentColor" stroke="none" />,
    segment: <><path d="M10 36 38 12" /><circle cx="10" cy="36" r="3" fill="currentColor" /><circle cx="38" cy="12" r="3" fill="currentColor" /></>,
    line: <><path d="M9 37 39 11" /><path d="m9 37 1-8m-1 8 8-1M39 11l-8 1m8-1-1 8" /></>,
    polygon: <path d="M24 8 42 39H6Z" />,
    angle: <><path d="M7 38h34M7 38 33 10" /><path d="M19 38a12 12 0 0 0-4-9" /></>,
    circle: <><circle cx="24" cy="24" r="17" /><circle cx="24" cy="24" r="2.5" fill="currentColor" /><circle cx="36" cy="12" r="3" fill="currentColor" /></>,
    circleRadius: <><circle cx="24" cy="24" r="17" /><path d="M24 24h17" /><circle cx="24" cy="24" r="2.5" fill="currentColor" /><circle cx="41" cy="24" r="2.5" fill="currentColor" /></>,
    circleThree: <><circle cx="24" cy="24" r="17" /><circle cx="24" cy="7" r="2.5" fill="currentColor" /><circle cx="9" cy="32" r="2.5" fill="currentColor" /><circle cx="39" cy="32" r="2.5" fill="currentColor" /></>,
    midpoint: <><path d="M7 24h34" /><circle cx="7" cy="24" r="2.5" fill="currentColor" /><circle cx="24" cy="24" r="3.5" fill="currentColor" /><circle cx="41" cy="24" r="2.5" fill="currentColor" /></>,
    parallel: <><path d="M7 19 35 7M13 41 41 29" /><path d="m32 8 3-1-1 3m4 18 3 1-1 3" /></>,
    perpendicular: <><path d="M7 38h34M24 38V8" /><path d="M24 31h7v7" /></>,
    perpendicularBisector: <><path d="M6 24h36M24 6v36" /><circle cx="6" cy="24" r="2" fill="currentColor" /><circle cx="42" cy="24" r="2" fill="currentColor" /><path d="M24 24h7v7" /></>,
    median: <><path d="M24 7 43 40H5Z M24 7v33" /><circle cx="24" cy="40" r="2.5" fill="currentColor" /></>,
    angleBisector: <><path d="M6 39h36M6 39 34 9M6 39 40 23" /><path d="M18 39a12 12 0 0 0-4-8" /></>,
    intersection: <><path d="M8 9 40 39M8 39 40 9" /><circle cx="24" cy="24" r="3.5" fill="currentColor" /></>,
  };
  return <svg className="tool-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[tool] ?? <text x="24" y="32" textAnchor="middle" fill="currentColor" stroke="none" fontSize="27">{TOOL_META[tool].icon}</text>}</svg>;
};
type HelpEntry = {
  title: string;
  tool?: Tool;
  mode: Mode;
  keepMode?: boolean;
  section: "shapes" | "constructions" | "text" | "view" | "functions" | "sliders" | "transform" | "objects";
  keywords: string;
  definition: string;
  instruction: string;
};
const HELP_ENTRIES: HelpEntry[] = [
  { title: "נקודה", tool: "point", mode: "coordinates", section: "shapes", keywords: "קואורדינטות שיעורים", definition: "מיקום במישור המתואר על ידי זוג שיעורים (x, y).", instruction: "בחרו נקודה ולחצו במקום הרצוי במישור. אפשר לשנות את שיעוריה במאפיינים." },
  { title: "קטע", tool: "segment", mode: "shapes", section: "shapes", keywords: "אורך צלע", definition: "חלק של ישר המוגבל בשתי נקודות קצה.", instruction: "בחרו קטע ולחצו על שתי נקודות קצה, לפי הסדר." },
  { title: "ישר", tool: "line", mode: "shapes", section: "shapes", keywords: "משוואה קו", definition: "קו הנמשך ללא סוף בשני הכיוונים דרך שתי נקודות.", instruction: "בחרו ישר ולחצו על שתי נקודות שהוא עובר דרכן." },
  { title: "מצולע", tool: "polygon", mode: "shapes", section: "shapes", keywords: "משולש מרובע שטח היקף", definition: "צורה סגורה המורכבת מקטעים המחברים קודקודים.", instruction: "בחרו מצולע ולחצו על הקודקודים לפי הסדר. לסגירה לחצו על הנקודה הראשונה או על סיום מצולע." },
  { title: "זווית", tool: "angle", mode: "measurement", section: "shapes", keywords: "מעלות גודל", definition: "פתיחה בין שתי קרניים בעלות קודקוד משותף.", instruction: "בחרו זווית ולחצו על שלוש נקודות. הנקודה השנייה היא קודקוד הזווית." },
  { title: "מעגל: מרכז ונקודה", tool: "circle", mode: "measurement", section: "shapes", keywords: "רדיוס", definition: "אוסף כל הנקודות שמרחקן מהמרכז שווה לרדיוס.", instruction: "בחרו את מרכז המעגל ואז נקודה על היקפו." },
  { title: "מעגל: מרכז ורדיוס", tool: "circleRadius", mode: "measurement", section: "shapes", keywords: "רדיוס מספר", definition: "מעגל נקבע על ידי מרכז ורדיוס: המרחק מהמרכז להיקף.", instruction: "בחרו מרכז, הזינו רדיוס בחלונית שנפתחת ואשרו." },
  { title: "מעגל דרך 3 נקודות", tool: "circleThree", mode: "measurement", section: "shapes", keywords: "מעגל חוסם", definition: "מעגל יחיד העובר דרך שלוש נקודות שאינן על ישר אחד.", instruction: "לחצו על שלושה מקומות במישור. אפשר לבחור נקודות קיימות או ליצור נקודות חדשות בלחיצה." },
  { title: "נקודת אמצע", tool: "midpoint", mode: "measurement", section: "constructions", keywords: "אמצע קטע צלע", definition: "נקודה המחלקת קטע לשני קטעים שווי אורך.", instruction: "בחרו קטע, ישר או צלע של מצולע המחוברים לשתי נקודות." },
  { title: "מקביל", tool: "parallel", mode: "measurement", section: "constructions", keywords: "ישרים מקבילים", definition: "ישרים באותו מישור שאינם נפגשים.", instruction: "בחרו קטע, ישר או צלע, ואחר כך נקודה שהישר המקביל יעבור דרכה." },
  { title: "מאונך", tool: "perpendicular", mode: "measurement", section: "constructions", keywords: "אנך ניצב תשעים מעלות", definition: "ישרים שנפגשים בזווית ישרה של 90°.", instruction: "בחרו קטע, ישר או צלע, ואחר כך נקודה שהישר המאונך יעבור דרכה." },
  { title: "גובה במשולש", tool: "perpendicular", mode: "measurement", section: "constructions", keywords: "גובה אנך למשולש", definition: "קטע מקודקוד המשולש אל הצלע שמולו או המשכה, המאונך לה.", instruction: "צרו משולש. בכלי מאונך בחרו את הצלע שמול הקודקוד ואז את הקודקוד. מתקבל ישר מאונך; לקטע גובה סמנו את נקודת החיתוך עם הצלע וצרו קטע מהקודקוד אליה." },
  { title: "אנך אמצעי", tool: "perpendicularBisector", mode: "measurement", section: "constructions", keywords: "חוצה קטע", definition: "ישר המאונך לקטע ועובר דרך נקודת האמצע שלו.", instruction: "בחרו קטע, ישר או צלע המחוברים לשתי נקודות. הכלי יוצר נקודת אמצע וישר מאונך דרכה." },
  { title: "תיכון במשולש", tool: "median", mode: "measurement", section: "constructions", keywords: "תיכון אמצע צלע", definition: "קטע מקודקוד המשולש אל אמצע הצלע שמולו.", instruction: "בחרו משולש ולאחר מכן את הקודקוד שממנו יוצא התיכון." },
  { title: "חוצה זווית", tool: "angleBisector", mode: "measurement", section: "constructions", keywords: "זוויות", definition: "קרן המחלקת זווית לשתי זוויות שוות.", instruction: "בחרו זווית קיימת; לחלופין בחרו שלוש נקודות, כשהשנייה היא קודקוד הזווית." },
  { title: "נקודות חיתוך", tool: "intersection", mode: "measurement", section: "constructions", keywords: "מפגש ישרים", definition: "נקודות משותפות לשני אובייקטים גאומטריים.", instruction: "בחרו אובייקט ראשון ואחריו אובייקט שני. אם יש חיתוך, הנקודות ייווצרו במישור." },
  { title: "טקסט חופשי", tool: "text", mode: "coordinates", section: "text", keywords: "כיתוב הערה", definition: "כיתוב המוצג במיקום שתבחרו במישור.", instruction: "פתחו טקסט והערות, כתבו את הטקסט ואז לחצו במישור כדי למקם אותו." },
  { title: "בחירה וגרירה", tool: "select", mode: "coordinates", section: "shapes", keywords: "הזזה עריכה מאפיינים", definition: "כלי לבחירת אובייקט, שינוי מאפייניו והזזת נקודות או טקסט.", instruction: "בחרו אובייקט כדי לפתוח את מאפייניו. גררו נקודה או טקסט כדי להזיז אותם." },
  { title: "הזזת מישור", tool: "pan", mode: "coordinates", section: "view", keywords: "תנועה גרירה תצוגה", definition: "שינוי האזור הנראה במישור בלי לשנות את מיקום האובייקטים ביחס לצירים.", instruction: "בחרו הזזת מישור וגררו את הרקע. התקרבו והתרחקו בעזרת גלגלת העכבר או פקדי התצוגה." },
  { title: "מרווח הצמדה", mode: "coordinates", keepMode: true, section: "view", keywords: "גודל שנתה רשת יחידות קנה מידה", definition: "המרווח ביחידות בין מיקומים שאליהם נקודות נצמדות כאשר ההצמדה לרשת פעילה.", instruction: "פתחו תצוגה והגדרות והקלידו ערך חיובי בשדה מרווח הצמדה." },
  { title: "הצמדה לרשת", mode: "coordinates", section: "view", keywords: "נקודות דיוק", definition: "מיקום נקודות על מפגשי קווי הרשת בעת יצירתן או גרירתן.", instruction: "הפעילו או כבו את המתג הצמדה לרשת בתצוגה והגדרות." },
  { title: "הצגת רשת", mode: "coordinates", section: "view", keywords: "סריג קווים", definition: "קווי העזר של מערכת הצירים.", instruction: "בתצוגה והגדרות הפעילו או כבו הצגת רשת; הצירים נשלטים בנפרד." },
  { title: "הצגת צירים ושמותיהם", mode: "coordinates", section: "view", keywords: "ציר אופקי אנכי הסתרה", definition: "ציר x אופקי וציר y אנכי מגדירים את הכיוונים במישור.", instruction: "בתצוגה והגדרות הפעילו או כבו הצגת צירים, ושנו את השמות בשדות שמתחת למתג." },
  { title: "הצגת מספרים", mode: "coordinates", section: "view", keywords: "שנתות ערכים", definition: "המספרים המציינים את ערכי השנתות על הצירים.", instruction: "הפעילו או כבו הצגת מספרים בתצוגה והגדרות." },
  { title: "קפיצות נפרדות בצירים", mode: "coordinates", keepMode: true, section: "view", keywords: "ציר x ציר y שנתות מרווח סולם", definition: "אפשר לבחור מרווח מספרי שונה בין שנתות ציר X ובין שנתות ציר Y.", instruction: "בתצוגה והגדרות הזינו ערכים חיוביים בשדות קפיצות בציר X וקפיצות בציר Y, למשל 1 ו־10." },
  { title: "תוויות מותאמות לצירים", mode: "coordinates", keepMode: true, section: "view", keywords: "שעות קילומטרים ערכים מותאמים טבלה ציר איקס וואי גרף", definition: "כיתובים אישיים במקום מספרים על שנתות מסוימות, כגון שעה בציר האופקי או מרחק בציר האנכי.", instruction: "פתחו תצוגה והגדרות ואז תוויות מותאמות לצירים. בחרו X או Y, הגדירו טווח ומלאו כיתוב לצד הערכים הרצויים בטבלה. השאירו שורה ריקה כדי להציג את המספר הרגיל." },
  { title: "שם הציר האופקי והאנכי", mode: "coordinates", keepMode: true, section: "view", keywords: "כותרת צירים יחידות שעות קמ x y", definition: "שם קצר המתאר מה נמדד לאורך כל ציר.", instruction: "בתצוגה והגדרות כתבו שם בשדות שם הציר האופקי ושם הציר האנכי; אפשר לשלב עם תוויות מותאמות לשנתות." },
  { title: "פונקציה קווית", mode: "linear", section: "functions", keywords: "גרף ישר משוואה שיפוע", definition: "פונקציה מהצורה y=mx+b שהגרף שלה הוא ישר.", instruction: "פתחו גרפים ופונקציות, לחצו הוספת פונקציה, הזינו משוואה ואשרו." },
  { title: "פונקציה ריבועית וכללית", mode: "graphs", section: "functions", keywords: "פרבולה גרפים משוואה", definition: "פונקציה ריבועית כוללת איבר x²; פונקציה כללית יכולה לכלול גם ביטויים אחרים.", instruction: "בסביבת גרפים ופונקציות פתחו הוספת פונקציה, הקלידו למשל y=x^2 ואשרו." },
  { title: "שרטוט גרף חופשי", tool: "sketch", mode: "graphs", section: "functions", keywords: "ציור ביד חופשית עקומה ישר פרבולה גרירה נקודה על גרף", definition: "גרף מצויר המתאר קשר חזותי בין גדלים. לשרטוט חופשי אין משוואה מחושבת.", instruction: "בחרו שרטוט גרף חופשי וגררו במישור בעזרת העכבר או האצבע. בסיום משיכה שמתאימה לישר או לפרבולה תתיישר לצורה; צורות אחרות יוחלקו. בכלי נקודה לחצו על השרטוט כדי להצמיד אליו נקודה. עברו לבחירה כדי להזיז או למחוק את השרטוט." },
  { title: "גרף דרך נקודות", tool: "pointGraph", mode: "graphs", section: "functions", keywords: "עקומה רציפה נקודות קיצון פיתול קו שבור ישרים חיבור נקודות", definition: "גרף רציף העובר דרך נקודות שסימנתם. אפשר לבחור עקומה חלקה, שבה נקודה גבוהה או נמוכה משכנותיה היא נקודת קיצון, או קווים ישרים בין הנקודות.", instruction: "בחרו גרף דרך נקודות, בחרו עקומה חלקה או קווים ישרים, ולחצו על נקודות קיימות או במקומות ריקים במישור. לסיום לחצו שוב על הנקודה האחרונה או על סיום הגרף. גרירת נקודה משנה את הגרף." },
  { title: "מחוון דינמי", mode: "graphs", section: "sliders", keywords: "משתנה פרמטר הזזה אנימציה", definition: "משתנה שאפשר לשנות את ערכו כדי לראות כיצד פונקציה תלויה בו.", instruction: "פתחו מחוונים דינמיים, הגדירו אות, ערך, טווח וצעד, ולחצו הוספת מחוון. השתמשו באות במשוואת הפונקציה." },
  { title: "מקלדת מתמטית", mode: "graphs", section: "functions", keywords: "משוואה נוסחה שורש חזקה שבר תפריט", definition: "מקלדת להזנת מספרים, משתנים וסימנים בעת הוספת פונקציה.", instruction: "פתחו הוספת פונקציה, הזינו משוואה בשדה או השתמשו במקשי המקלדת שמתחתיו; תפריט שלושת הקווים בשדה מציע מבנים נוספים." },
  { title: "הזזה", mode: "advanced", section: "transform", keywords: "טרנספורמציה העתקה וקטור", definition: "העברת כל נקודה באותו מרחק ובאותו כיוון: (x,y) הופך ל־(x+Δx,y+Δy).", instruction: "בחרו אובייקט, פתחו טרנספורמציות, הזינו Δx ו־Δy ולחצו הזזה. נוצר עותק מוזז." },
  { title: "סיבוב סביב הראשית", mode: "advanced", section: "transform", keywords: "טרנספורמציה זווית", definition: "סיבוב צורה סביב הנקודה (0,0) בזווית נתונה.", instruction: "בחרו אובייקט, פתחו טרנספורמציות, הזינו זווית במעלות ולחצו סיבוב סביב הראשית." },
  { title: "שיקוף בציר x", mode: "advanced", section: "transform", keywords: "טרנספורמציה תמונת מראה", definition: "תמונת מראה ביחס לציר האופקי: (x,y) הופך ל־(x,−y).", instruction: "בחרו אובייקט, פתחו טרנספורמציות ולחצו שיקוף בציר x." },
  { title: "שיקוף בציר y", mode: "advanced", section: "transform", keywords: "טרנספורמציה תמונת מראה", definition: "תמונת מראה ביחס לציר האנכי: (x,y) הופך ל־(−x,y).", instruction: "בחרו אובייקט, פתחו טרנספורמציות ולחצו שיקוף בציר y." },
  { title: "שיקוף ב־y=x", mode: "advanced", section: "transform", keywords: "טרנספורמציה תמונת מראה", definition: "תמונת מראה ביחס לישר y=x: שיעורי הנקודה מתחלפים.", instruction: "בחרו אובייקט, פתחו טרנספורמציות ולחצו שיקוף ב־y=x." },
  { title: "זום והתקרבות", mode: "coordinates", keepMode: true, section: "view", keywords: "הגדלה הקטנה פלוס מינוס", definition: "שינוי גודל התצוגה של המישור ללא שינוי שיעורי הנקודות.", instruction: "השתמשו בכפתורי + ו־− שליד אחוז התצוגה במישור." },
  { title: "איפוס תצוגה", mode: "coordinates", keepMode: true, section: "view", keywords: "מרכוז התאמה", definition: "התאמת המבט במישור לאובייקטים הקיימים.", instruction: "לחצו איפוס תצוגה בכותרת. האובייקטים עצמם אינם נמחקים." },
  { title: "רשימת אובייקטים ומאפיינים", mode: "coordinates", keepMode: true, section: "objects", keywords: "צבע עובי הסתרה מדידות מחיקה", definition: "הרשימה מציגה את הפריטים שנוצרו ומאפשרת לערוך כל אחד מהם.", instruction: "בחרו פריט ברשימת האובייקטים בצד המישור כדי לפתוח את מאפייניו. אפשר לפתוח ולסגור כל פריט ברשימה." },
  { title: "נקודה על אובייקט", mode: "coordinates", keepMode: true, section: "shapes", keywords: "הצמדה קטע ישר מעגל פונקציה גרף משורטט תלות", definition: "נקודה התלויה באובייקט אחר ונשארת עליו גם כשהיא זזה.", instruction: "בחרו כלי נקודה ולחצו ישירות על קטע, ישר, צלע, מעגל, גרף פונקציה או גרף משורטט. גררו את הנקודה בכלי בחירה כדי להזיזה לאורך האובייקט." },
  { title: "שם וצביעה של אובייקט", mode: "coordinates", keepMode: true, section: "objects", keywords: "שם שינוי שם צבע פלטה", definition: "שם וצבע מבחינים בין פריטים במישור וברשימת האובייקטים.", instruction: "בחרו אובייקט ברשימה. ערכו את שמו אם השדה פתוח לעריכה, ובחרו צבע בעיגולי הצבע במאפיינים. שמות הנגזרים מנקודות הבנייה מוצגים לקריאה בלבד." },
  { title: "עובי וסגנון קו", mode: "coordinates", keepMode: true, section: "objects", keywords: "עובי סגנון רציף מקווקו מנוקד קו", definition: "העובי וסגנון המשיכה קובעים את מראה האובייקט.", instruction: "פתחו מאפיינים של קו או צורה ברשימת האובייקטים ובחרו עובי וסגנון: רציף, מקווקו או מנוקד." },
  { title: "הצגה, הסתרה ומחיקה", mode: "coordinates", keepMode: true, section: "objects", keywords: "נראות להציג להסתיר למחוק אובייקט", definition: "אפשר להסיר פריט מהתצוגה בלי למחוק אותו, או למחוק אותו לגמרי.", instruction: "במאפייני האובייקט הפעילו או כבו הצגת האובייקט במישור. למחיקה לחצו מחיקת האובייקט בתחתית המאפיינים." },
  { title: "מאפייני נקודה", mode: "coordinates", keepMode: true, section: "objects", keywords: "שיעורים קואורדינטות x y שם קווי עזר", definition: "נקודה יכולה להציג שם, שיעורים וקווי עזר לצירים.", instruction: "בחרו נקודה ברשימה וערכו X ו־Y כאשר אינם תלויים באובייקט אחר. הפעילו בנפרד הצגת שם, הצגת שיעורים וקווי עזר לצירים." },
  { title: "מאפייני קטע וישר", mode: "shapes", keepMode: true, section: "objects", keywords: "אורך שיפוע משוואת הישר תווית קטע", definition: "קטע מציג את אורכו ושיפועו; ישר יכול להציג שיפוע ומשוואת ישר.", instruction: "פתחו את מאפייני הקטע או הישר ברשימת האובייקטים והפעילו הצגת אורך, שיפוע או משוואת הישר לפי סוגו. הערכים מופיעים לצד המתגים." },
  { title: "מאפייני זווית", mode: "measurement", keepMode: true, section: "objects", keywords: "מעלות גודל זווית", definition: "גודל הזווית נמדד במעלות.", instruction: "בחרו זווית ברשימת האובייקטים והפעילו או כבו הצגת גודל זווית במאפיינים." },
  { title: "מאפייני מצולע", mode: "shapes", keepMode: true, section: "objects", keywords: "אורכי צלעות היקף שטח זוויות מילוי", definition: "למצולע אפשר להציג מדידות של צלעות, זוויות, היקף ושטח.", instruction: "בחרו מצולע ברשימת האובייקטים. הפעילו מדידות רצויות לצד הערכים שלהן ובחרו צבע מילוי, עובי וסגנון קו במאפיינים." },
  { title: "מאפייני מעגל", mode: "measurement", keepMode: true, section: "objects", keywords: "מרכז רדיוס קוטר היקף שטח מילוי", definition: "למעגל יש מרכז ורדיוס, וממנו אפשר לחשב קוטר, היקף ושטח.", instruction: "בחרו מעגל ברשימת האובייקטים והפעילו את המדידות הרצויות. אפשר לערוך רדיוס של מעגל שאינו נקבע על ידי נקודת היקף, ולבחור מילוי ומראה קו." },
  { title: "עריכת פונקציה ותווית", mode: "graphs", keepMode: true, section: "objects", keywords: "משוואה גרף הצגת תווית עריכה", definition: "המשוואה מגדירה את הגרף וניתן לשנות את הכיתוב המוצג עליו.", instruction: "בחרו פונקציה ברשימת האובייקטים, שנו את המשוואה במאפיינים והפעילו או כבו הצגת תווית הגרף." },
  { title: "טבלת ערכים ותחום פונקציה", mode: "graphs", keepMode: true, section: "objects", keywords: "טבלה x y נקודות קצה פתוח סגור תחום", definition: "טבלה מראה ערכי פונקציה לדוגמא; תחום מגביל את חלק הגרף המוצג.", instruction: "במאפייני פונקציה פתחו טבלת ערכים, הגדירו גבולות תחום לפי הצורך ובחרו אם קצות התחום פתוחים או סגורים." },
  { title: "מאפייני גרף משורטט", mode: "graphs", keepMode: true, section: "objects", keywords: "שרטוט חופשי צבע עובי סגנון הזזה", definition: "שרטוט חופשי נשמר כגרף שאפשר לבחור ולעצב.", instruction: "בחרו את השרטוט ברשימת האובייקטים כדי לשנות שם, צבע, עובי, סגנון ונראות; בכלי בחירה גררו אותו במישור." },
  { title: "עריכת טקסט", mode: "coordinates", keepMode: true, section: "objects", keywords: "הערה גודל גופן מודגש צבע", definition: "טקסט הוא אובייקט שאפשר לשנות לאחר מיקומו.", instruction: "בחרו את הטקסט ברשימת האובייקטים ושנו את התוכן, גודל הגופן, הדגשה, צבע ונראות במאפיינים. אפשר לגרור אותו במישור." },
  { title: "מאפייני מחוון", mode: "graphs", keepMode: true, section: "objects", keywords: "משתנה טווח מינימום מקסימום צעד ערך הצגה על המישור", definition: "למחוון יש ערך משתנה, טווח וצעד; אפשר להציג אותו על המישור.", instruction: "בחרו מחוון ברשימת האובייקטים כדי לשנות ערך, גבולות, צעד והצגה על המישור. שינוי ערכו מעדכן פונקציות שמשתמשות במשתנה." },
  { title: "ביטול וביצוע מחדש", mode: "coordinates", keepMode: true, section: "view", keywords: "undo redo חזור", definition: "חזרה לפעולה קודמת או החזרת פעולה שבוטלה.", instruction: "השתמשו בשני כפתורי החצים ליד חדש בכותרת." },
  { title: "ייצוא PNG", mode: "coordinates", keepMode: true, section: "view", keywords: "הורדה תמונה שמירה", definition: "שמירת תמונה של המישור והאובייקטים שעליו.", instruction: "בתפריט קובץ בכותרת לחצו ייצוא PNG כדי להוריד תמונה." },
  { title: "שמירת שרטוט", mode: "coordinates", keepMode: true, section: "view", keywords: "שמירה קובץ הורדה merhav שאלה", definition: "שמירת השרטוט כקובץ מסוג merhav שאפשר לפתוח שוב ולהמשיך לגרור ולשנות.", instruction: "בתפריט קובץ בכותרת לחצו שמירת שרטוט, בחרו שם ולחצו שמירה." },
  { title: "פתיחת שרטוט", mode: "coordinates", keepMode: true, section: "view", keywords: "פתיחה טעינה העלאה קובץ merhav שאלה", definition: "פתיחת שרטוט שנשמר כקובץ מסוג merhav, עם כל האובייקטים והגדרות התצוגה.", instruction: "בתפריט קובץ בכותרת לחצו פתיחת שרטוט, או גררו את הקובץ אל המישור." },
  { title: "דף חדש", mode: "coordinates", keepMode: true, section: "view", keywords: "איפוס הכל התחלה מחדש", definition: "פתיחת מישור עבודה ריק.", instruction: "לחצו + חדש בכותרת כדי להתחיל דף חדש." },
];
const STROKE_STYLES: { value: StrokeStyle; label: string }[] = [
  { value: "solid", label: "רציף" },
  { value: "dashed", label: "מקווקו" },
  { value: "dotted", label: "מנוקד" },
];
const strokeDash = (style: StrokeStyle) =>
  style === "dashed" ? [10, 7] : style === "dotted" ? [2, 6] : [];
const MathDisplay = ({ latex }: { latex: string }) =>
  createElement("math-display", { value: latex, dir: "ltr" });
const canvasEquation = (raw: string) =>
  raw
    .replace(/sqrt\(([^()]*)\)/g, "√($1)")
    .replace(/\^2/g, "²")
    .replace(/\^3/g, "³")
    .replace(/\*/g, "·")
    .replace(/-/g, "−");

const hasDerivedName = (object: MathObject) =>
  object.type === "segment" ||
  object.type === "line" ||
  object.type === "angle" ||
  object.type === "polygon" ||
  object.type === "circle";

const derivedObjectName = (
  object: MathObject,
  allObjects: MathObject[],
): string => {
  const pointName = (id?: string) =>
    allObjects.find((candidate) => candidate.type === "point" && candidate.id === id)
      ?.name;
  if (object.type === "segment" || object.type === "line") {
    if (object.construction?.kind === "median") {
      const a = pointName(object.aId),
        b = pointName(object.bId);
      return a && b ? `תיכון ${a}${b}` : "תיכון במשולש";
    }
    if (
      object.construction?.kind === "parallel" ||
      object.construction?.kind === "perpendicular"
    ) {
      const construction = object.construction;
      const source = allObjects.find(
        (candidate) => candidate.id === construction.sourceId,
      );
      const sourceEdgeName = [
        pointName(construction.sourceAId),
        pointName(construction.sourceBId),
      ]
        .filter(Boolean)
        .join("");
      if (source || sourceEdgeName) {
        const relation =
          construction.kind === "parallel" ? "מקביל" : "מאונך";
        return `${relation} ל־${source ? derivedObjectName(source, allObjects) : sourceEdgeName}`;
      }
    }
    if (object.construction?.kind === "angleBisector") {
      const construction = object.construction,
        angle = construction.angleId
          ? allObjects.find(
              (candidate): candidate is AngleObject =>
                candidate.type === "angle" && candidate.id === construction.angleId,
            )
          : undefined,
        angleName = angle
          ? derivedObjectName(angle, allObjects)
          : [construction.aId, construction.vertexId, construction.cId]
              .map(pointName)
              .filter(Boolean)
              .join("");
      if (angleName) return `חוצה זווית ${angleName.replace(/^∠/, "")}`;
    }
    const a = pointName(object.aId),
      b = pointName(object.bId);
    return a && b ? `${a}${b}` : object.name;
  }
  if (object.type === "angle") {
    const a = pointName(object.aId),
      vertex = pointName(object.vertexId),
      c = pointName(object.cId);
    return a && vertex && c ? `∠${a}${vertex}${c}` : object.name;
  }
  if (object.type === "polygon") {
    const names = object.pointIds.map(pointName);
    return names.every(Boolean) ? names.join("") : object.name;
  }
  if (object.type === "circle") {
    if (object.threePointIds) {
      const names = object.threePointIds.map(pointName);
      if (names.every(Boolean)) return `מעגל ${names.join("")}`;
    }
    const center = pointName(object.centerId);
    return center ? `מעגל ${center}` : object.name;
  }
  return object.name;
};

const objectSummary = (object: MathObject, allObjects: MathObject[]) => {
  const name = derivedObjectName(object, allObjects);
  if (object.type === "point")
    return `${object.name} (${round(object.x)}, ${round(object.y)})`;
  if (object.type === "segment") {
    const kind = object.construction?.kind === "median" ? "תיכון" : "קטע";
    return `${kind} ${name.replace(/^תיכון\s+/, "")}`;
  }
  if (object.type === "line") return `ישר ${name}`;
  if (object.type === "angle") return `זווית ${name.replace(/^∠/, "")}`;
  if (object.type === "polygon") {
    const count = object.pointIds.length,
      kind = count === 3 ? "משולש" : count === 4 ? "מרובע" : "מצולע";
    return `${kind} ${name}`;
  }
  if (object.type === "circle") return name;
  if (object.type === "slider") return `מחוון ${object.name} = ${round(object.value, 4)}`;
  if (object.type === "text") {
    const compact = object.text.replace(/\s+/g, " ").trim();
    return compact.length > 42 ? `${compact.slice(0, 42)}…` : compact || "טקסט";
  }
  if (object.type === "function") return object.expression;
  if (object.type === "sketch") return object.name;
  return object.name;
};

const ObjectNameDisplay = ({
  object,
  allObjects,
}: {
  object: MathObject;
  allObjects: MathObject[];
}) => {
  if (
    (object.type === "segment" || object.type === "line") &&
    (object.construction?.kind === "parallel" ||
      object.construction?.kind === "perpendicular")
  ) {
    const construction = object.construction;
    const source = allObjects.find(
      (candidate) => candidate.id === construction.sourceId,
      ),
      sourceEdgeName = [construction.sourceAId, construction.sourceBId]
        .map((id) =>
          allObjects.find(
            (candidate) => candidate.type === "point" && candidate.id === id,
          )?.name,
        )
        .filter(Boolean)
        .join("");
    return (
      <>
        {construction.kind === "parallel" ? "מקביל" : "מאונך"} ל־
        <bdi dir="ltr">
          {source
            ? derivedObjectName(source, allObjects)
            : sourceEdgeName || object.name}
        </bdi>
      </>
    );
  }
  return <bdi dir="ltr">{derivedObjectName(object, allObjects)}</bdi>;
};
const GRID_PIXELS = 64;
const scaleForGridStep = (step: number) => GRID_PIXELS / step;
const clampScale = (scale: number, step: number) =>
  Math.max(
    scaleForGridStep(step) / 40,
    Math.min(scaleForGridStep(step) * 40, scale),
  );
type QuadrantView = "all" | "q1" | "q2" | "q3" | "q4" | "top" | "bottom" | "right" | "left";
const QUADRANT_VIEWS: { value: QuadrantView; label: string }[] = [
  { value: "all", label: "כל הרבעים" },
  { value: "q1", label: "רבע ראשון (I)" },
  { value: "q2", label: "רבע שני (II)" },
  { value: "q3", label: "רבע שלישי (III)" },
  { value: "q4", label: "רבע רביעי (IV)" },
  { value: "top", label: "חצי עליון (I + II)" },
  { value: "bottom", label: "חצי תחתון (III + IV)" },
  { value: "right", label: "חצי ימני (I + IV)" },
  { value: "left", label: "חצי שמאלי (II + III)" },
];
const QUADRANT_ORIGIN_MARGIN = 44;
// Visible world region for a quadrant view: each bound is either 0 or unbounded.
const quadrantBounds = (view: QuadrantView) => ({
  xMin: ["q1", "q4", "right"].includes(view) ? 0 : -Infinity,
  xMax: ["q2", "q3", "left"].includes(view) ? 0 : Infinity,
  yMin: ["q1", "q2", "top"].includes(view) ? 0 : -Infinity,
  yMax: ["q3", "q4", "bottom"].includes(view) ? 0 : Infinity,
});

const ToolSection = ({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) => (
  <section className={`tool-section ${open ? "open" : ""}`}>
    <button
      className="tool-section-head"
      type="button"
      onClick={onToggle}
      aria-expanded={open}
    >
      <span>{title}</span>
      <b>{open ? "⌄" : "›"}</b>
    </button>
    {open && <div className="tool-section-body">{children}</div>}
  </section>
);


const valuesAreLinear = (evaluate: (x: number) => number) => {
  const values = [-2, -1, 0, 1, 2].map(evaluate);
  if (values.some((value) => !Number.isFinite(value))) return false;
  const tolerance = Math.max(1, ...values.map(Math.abs)) * 1e-7;
  const differences = values
    .slice(1)
    .map((value, index) => value - values[index]);
  return differences.every(
    (value) => Math.abs(value - differences[0]) < tolerance,
  );
};

const valuesAreQuadratic = (evaluate: (x: number) => number) => {
  const values = [-2, -1, 0, 1, 2].map(evaluate);
  if (values.some((value) => !Number.isFinite(value))) return false;
  const second = values
    .slice(0, 3)
    .map(
      (_, index) => values[index + 2] - 2 * values[index + 1] + values[index],
    );
  const tolerance = Math.max(1, ...values.map(Math.abs)) * 1e-7;
  return (
    Math.abs(second[0]) > tolerance &&
    Math.abs(second[1] - second[0]) < tolerance &&
    Math.abs(second[2] - second[1]) < tolerance
  );
};

export default function CoordinateWorkspace() {
  const canvasRef = useRef<HTMLCanvasElement>(null),
    wrapRef = useRef<HTMLDivElement>(null),
    keyboardHostRef = useRef<HTMLDivElement>(null),
    labelHitboxesRef = useRef<LabelHitbox[]>([]),
    textHitboxesRef = useRef<TextHitbox[]>([]);
  const keyboardFieldRef = useRef<MathKeyboardElement | null>(null),
    dragStartObjectsRef = useRef<MathObject[] | null>(null),
    cropDragRef = useRef<CropDrag | null>(null),
    sceneInputRef = useRef<HTMLInputElement>(null);
  const [objects, setObjects] = useState<MathObject[]>([]),
    [history, setHistory] = useState<MathObject[][]>([]),
    [future, setFuture] = useState<MathObject[][]>([]);
  const sketchRef = useRef<Point[] | null>(null);
  const [sketchPreview, setSketchPreview] = useState<Point[] | null>(null);
  const [tool, setTool] = useState<Tool>("select"),
    [mode, setMode] = useState<Mode>("coordinates"),
    [selectedId, setSelectedId] = useState<string | null>(null),
    [openPropertiesId, setOpenPropertiesId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<Viewport>({
      centerX: 0,
      centerY: 0,
      scale: scaleForGridStep(1),
    }),
    [gridStep, setGridStep] = useState(1),
    [gridStepInput, setGridStepInput] = useState("1");
  const [xTickStep, setXTickStep] = useState(1),
    [yTickStep, setYTickStep] = useState(1),
    [xTickInput, setXTickInput] = useState("1"),
    [yTickInput, setYTickInput] = useState("1"),
    [axisLabels, setAxisLabels] = useState<{ x: Record<number, string>; y: Record<number, string> }>({ x: {}, y: {} }),
    [labelAxis, setLabelAxis] = useState<"x" | "y">("x"),
    [labelRange, setLabelRange] = useState(20);
  const [snap, setSnap] = useState(true),
    [showGrid, setShowGrid] = useState(true),
    [showAxes, setShowAxes] = useState(true),
    [showNumbers, setShowNumbers] = useState(true),
    [quadrantView, setQuadrantView] = useState<QuadrantView>("all"),
    [crop, setCrop] = useState<{ rect: CropRect | null; dragging: boolean } | null>(null),
    [clipToQuadrants, setClipToQuadrants] = useState(true),
    [xAxisName, setXAxisName] = useState("x"),
    [yAxisName, setYAxisName] = useState("y"),
    [axisFontScale, setAxisFontScale] = useState(1),
    [pending, setPending] = useState<ConstructionPoint | null>(null);
  const [radiusDialogOpen, setRadiusDialogOpen] = useState(false),
    [radiusInput, setRadiusInput] = useState("1");
  const [anglePending, setAnglePending] = useState<string[]>([]),
    [polygonPending, setPolygonPending] = useState<string[]>([]),
    [graphPending, setGraphPending] = useState<string[]>([]),
    [graphInterpolation, setGraphInterpolation] = useState<GraphInterpolation>("smooth"),
    [objectPending, setObjectPending] = useState<string | null>(null),
    [linearPending, setLinearPending] = useState<LinearReference | null>(null),
    [pointer, setPointer] = useState<Point | null>(null),
    [intersectionCandidates, setIntersectionCandidates] = useState<IntersectionCandidate[]>([]);
  const [dragging, setDragging] = useState<{
      kind: "pan" | "point" | "label" | "text" | "sketch";
      id?: string;
      labelKey?: string;
      startOffset?: Point;
      sx: number;
      sy: number;
      origin: Viewport;
    } | null>(null),
    [feedback, setFeedback] = useState<string | null>(null),
    [magneticTarget, setMagneticTarget] = useState<string | null>(null);
  const [equation, setEquation] = useState("y=2x+1"),
    [equationLatex, setEquationLatex] = useState("y=2x+1"),
    [functionKind, setFunctionKind] = useState<FunctionKind>("linear"),
    [keyboardOpen, setKeyboardOpen] = useState(false),
    [editingFunctionId, setEditingFunctionId] = useState<string | null>(null);
  const [leftOpen, setLeftOpen] = useState(true),
    [rightOpen, setRightOpen] = useState(true),
    [helpOpen, setHelpOpen] = useState(false),
    [helpQuery, setHelpQuery] = useState(""),
    [toolHint, setToolHint] = useState<{ entry: HelpEntry; left: number; top: number } | null>(null),
    [sections, setSections] = useState<Record<string, boolean>>(
      MODE_DEFAULT_SECTIONS.coordinates,
    );
  const [sliderName, setSliderName] = useState("a"),
    [sliderMin, setSliderMin] = useState(-5),
    [sliderMax, setSliderMax] = useState(5),
    [sliderStep, setSliderStep] = useState(0.1),
    [sliderValue, setSliderValue] = useState(1);
  const [fileMenu, setFileMenu] = useState<{ left: number; top: number } | null>(null),
    [saveDialogOpen, setSaveDialogOpen] = useState(false),
    [sceneTitle, setSceneTitle] = useState("שרטוט"),
    [sceneDragOver, setSceneDragOver] = useState(false);
  const [textDraft, setTextDraft] = useState(""),
    [textSize, setTextSize] = useState(24),
    [textBold, setTextBold] = useState(false);
  const [sliderPanelPos, setSliderPanelPos] = useState({ x: 18, y: 64 }),
    [sliderPanelDrag, setSliderPanelDrag] = useState<{
      offsetX: number;
      offsetY: number;
    } | null>(null);
  const [moveX, setMoveX] = useState(2),
    [moveY, setMoveY] = useState(1),
    [rotation, setRotation] = useState(90);

  const selected = objects.find((o) => o.id === selectedId) ?? null;
  const sliders = objects.filter((o): o is SliderObject => o.type === "slider");
  const canvasSliders = sliders.filter((slider) => slider.showOnCanvas && !slider.hidden);
  const variables = Object.fromEntries(sliders.map((s) => [s.name, s.value]));
  const pushObjects = useCallback(
    (next: MathObject[]) => {
      setHistory((h) => [...h.slice(-49), objects]);
      setObjects(next);
      setFuture([]);
    },
    [objects],
  );
  const toggleSection = (key: string) =>
    setSections((s) => ({ ...s, [key]: !s[key] }));
  const resetPending = () => {
    setPending(null);
    setAnglePending([]);
    setPolygonPending([]);
    setGraphPending([]);
    setObjectPending(null);
    setLinearPending(null);
    setIntersectionCandidates([]);
    setRadiusDialogOpen(false);
    setFeedback(null);
  };
  const chooseTool = (next: Tool) => {
    setTool(next);
    setToolHint(null);
    resetPending();
  };
  const showToolHint = (next: Tool, button: HTMLButtonElement) => {
    const entry = HELP_ENTRIES.find((item) => item.tool === next && item.title === TOOL_META[next].label);
    if (!entry) return;
    const rect = button.getBoundingClientRect();
    setToolHint({ entry, left: Math.max(8, rect.left - 278), top: Math.max(8, Math.min(rect.top, window.innerHeight - 150)) });
  };
  const openHelpTool = (entry: HelpEntry) => {
    if (!entry.keepMode && mode !== entry.mode) {
      setMode(entry.mode);
      setSections({ ...MODE_DEFAULT_SECTIONS[entry.mode], ...(entry.section === "objects" ? {} : { [entry.section]: true }) });
    } else if (entry.section !== "objects") {
      setSections((current) => ({ ...current, [entry.section]: true }));
    }
    if (entry.section === "objects") {
      setLeftOpen(true);
      if (selectedId) setOpenPropertiesId(selectedId);
    }
    if (entry.tool) chooseTool(entry.tool);
    setRightOpen(true);
    setHelpOpen(false);
    setHelpQuery("");
  };
  const matchingHelp = HELP_ENTRIES.filter((entry) =>
    `${entry.title} ${entry.tool ? TOOL_META[entry.tool].label : ""} ${entry.keywords} ${entry.definition} ${entry.instruction}`
      .toLocaleLowerCase("he")
      .includes(helpQuery.trim().toLocaleLowerCase("he")),
  );

  useEffect(() => {
    let disposed = false;
    const build = () => {
      if (
        disposed ||
        !keyboardHostRef.current ||
        keyboardFieldRef.current ||
        !customElements.get("math-keyboard-field")
      )
        return;
      const field = document.createElement(
        "math-keyboard-field",
      ) as MathKeyboardElement;
      field.setAttribute("placeholder", "הזינו פונקציה");
      field.setAttribute("function-mode", "");
      field.setAttribute("value", equationLatex);
      field.addEventListener("mkf-input", (e) => {
        setEquation(field.getValue("ascii-math"));
        setEquationLatex((e as CustomEvent<{ latex: string }>).detail.latex);
      });
      keyboardHostRef.current.replaceChildren(field);
      keyboardFieldRef.current = field;
    };
    if (customElements.get("math-keyboard-field")) build();
    else {
      const existing = document.querySelector<HTMLScriptElement>(
          'script[data-math-keyboard="true"]',
        ),
        script = existing ?? document.createElement("script");
      script.addEventListener("load", build);
      if (!existing) {
        script.src = "./math-keyboard.js?v=function-parser-3";
        script.dataset.mathKeyboard = "true";
        document.head.appendChild(script);
      }
    }
    return () => {
      disposed = true;
    };
  }, []);
  useEffect(() => {
    if (keyboardOpen && keyboardFieldRef.current) {
      keyboardFieldRef.current.value = equationLatex;
      requestAnimationFrame(() => keyboardFieldRef.current?.focus());
    }
  }, [keyboardOpen, equationLatex]);

  const expressionEvaluator = useCallback(
    (raw: string) => parseEquation(raw, variables),
    [variables],
  );

  const { pointById, segmentPoints, circleData } = useMemo(
    () => createGeometryResolver(objects, expressionEvaluator),
    [objects, expressionEvaluator],
  );
  useEffect(() => {
    // Remember where each intersection point now is, so it stays on the same branch next time.
    const updates = new Map<string, Point>();
    objects.forEach((o) => {
      if (o.type !== "point" || o.dependency?.kind !== "intersection") return;
      const resolved = pointById(o.id);
      if (resolved && !resolved.detached && distance(resolved, o) > 1e-7) updates.set(o.id, resolved);
    });
    if (updates.size)
      setObjects((current) =>
        current.map((o) => {
          const update = updates.get(o.id);
          return update && o.type === "point" ? { ...o, x: update.x, y: update.y } : o;
        }),
      );
  }, [objects, pointById]);
  useEffect(() => {
    // A graph through marked points follows its points whenever they move.
    const updates = new Map<string, Point[]>();
    objects.forEach((o) => {
      if (o.type !== "sketch" || !o.pointIds) return;
      const marked = o.pointIds.map((id) => pointById(id)).filter((p): p is PointObject => Boolean(p) && !p!.detached);
      if (marked.length < 2) return;
      const points = graphThroughPoints(marked, o.interpolation ?? "smooth");
      if (points.length !== o.points.length || points.some((p, i) => distance(p, o.points[i]) > 1e-9)) updates.set(o.id, points);
    });
    if (updates.size)
      setObjects((current) =>
        current.map((o) => {
          const points = updates.get(o.id);
          return points && o.type === "sketch" ? { ...o, points } : o;
        }),
      );
  }, [objects, pointById]);
  const polygonPoints = useCallback(
    (o: PolygonObject) =>
      o.pointIds
        .map((id) => pointById(id))
        .filter((p): p is PointObject => Boolean(p)),
    [pointById],
  );
  const worldToScreen = useCallback(
    (x: number, y: number, w: number, h: number) => ({
      x: w / 2 + (x - viewport.centerX) * viewport.scale * gridStep / xTickStep,
      y: h / 2 - (y - viewport.centerY) * viewport.scale * gridStep / yTickStep,
    }),
    [viewport, gridStep, xTickStep, yTickStep],
  );
  const screenToWorld = useCallback(
    (x: number, y: number, w: number, h: number) => ({
      x: (x - w / 2) * xTickStep / (viewport.scale * gridStep) + viewport.centerX,
      y: -(y - h / 2) * yTickStep / (viewport.scale * gridStep) + viewport.centerY,
    }),
    [viewport, gridStep, xTickStep, yTickStep],
  );
  const lineAcross = (a: Point, b: Point, w: number, h: number) => {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      c: { x: number; y: number; t: number }[] = [];
    if (Math.abs(dx) > 1e-9)
      for (const x of [0, w]) {
        const t = (x - a.x) / dx,
          y = a.y + t * dy;
        if (y >= -1 && y <= h + 1) c.push({ x, y, t });
      }
    if (Math.abs(dy) > 1e-9)
      for (const y of [0, h]) {
        const t = (y - a.y) / dy,
          x = a.x + t * dx;
        if (x >= -1 && x <= w + 1) c.push({ x, y, t });
      }
    c.sort((p, q) => p.t - q.t);
    return c.length >= 2 ? [c[0], c.at(-1)!] : [a, b];
  };
  const drawLabel = (
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    color: string,
    objectId: string,
    key: string,
  ) => {
    const object = objects.find((candidate) => candidate.id === objectId),
      offset = object?.labelOffsets?.[key] ?? { x: 0, y: 0 },
      drawX = x + offset.x,
      drawY = y + offset.y;
    ctx.save();
    ctx.font = '600 14px "Latin Modern Math",serif';
    const width = ctx.measureText(text).width + 14;
    ctx.fillStyle = "rgba(255,255,255,.95)";
    ctx.strokeStyle = color + "66";
    ctx.beginPath();
    ctx.roundRect(drawX - width / 2, drawY - 13, width, 26, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, drawX, drawY);
    ctx.restore();
    labelHitboxesRef.current.push({
      objectId,
      key,
      anchorX: x,
      anchorY: y,
      x: drawX - width / 2,
      y: drawY - 13,
      width,
      height: 26,
    });
  };

  const lineEquation = (a: Point, b: Point) => {
    if (Math.abs(a.x - b.x) < 1e-10) return `x=${round(a.x)}`;
    const m = (b.y - a.y) / (b.x - a.x);
    const intercept = a.y - m * a.x;
    const mText =
      Math.abs(m - 1) < 1e-10
        ? ""
        : Math.abs(m + 1) < 1e-10
          ? "−"
          : String(round(m));
    const bText =
      Math.abs(intercept) < 1e-10
        ? ""
        : `${intercept > 0 ? "+" : "−"}${round(Math.abs(intercept))}`;
    return `y=${mText}x${bText}`;
  };

  const draw = useCallback(() => {
    const canvas = canvasRef.current,
      wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const rect = wrap.getBoundingClientRect(),
      dpr = window.devicePixelRatio || 1;
    if (
      canvas.width !== Math.round(rect.width * dpr) ||
      canvas.height !== Math.round(rect.height * dpr)
    ) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.direction = "ltr";
    const w = rect.width,
      h = rect.height;
    labelHitboxesRef.current = [];
    textHitboxesRef.current = [];
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    const visibleStepFor = (step: number) =>
        step * viewport.scale * gridStep / step < 28
          ? step * Math.ceil(28 / (viewport.scale * gridStep))
          : step,
      visibleXStep = visibleStepFor(xTickStep),
      visibleYStep = visibleStepFor(yTickStep),
      customXLabels = new Map(Object.entries(axisLabels.x).filter(([, label]) => label.trim()).map(([value, label]) => [Number(value), label.trim()] as const)),
      customYLabels = new Map(Object.entries(axisLabels.y).filter(([, label]) => label.trim()).map(([value, label]) => [Number(value), label.trim()] as const)),
      minX = viewport.centerX - w * xTickStep / (2 * viewport.scale * gridStep),
      maxX = viewport.centerX + w * xTickStep / (2 * viewport.scale * gridStep),
      minY = viewport.centerY - h * yTickStep / (2 * viewport.scale * gridStep),
      maxY = viewport.centerY + h * yTickStep / (2 * viewport.scale * gridStep);
    const region = quadrantView === "all" ? null : quadrantBounds(quadrantView),
      regionOrigin = worldToScreen(0, 0, w, h),
      regionRect = region && {
        left: region.xMin === 0 ? Math.max(0, Math.min(w, regionOrigin.x)) : 0,
        right: region.xMax === 0 ? Math.max(0, Math.min(w, regionOrigin.x)) : w,
        top: region.yMax === 0 ? Math.max(0, Math.min(h, regionOrigin.y)) : 0,
        bottom: region.yMin === 0 ? Math.max(0, Math.min(h, regionOrigin.y)) : h,
      },
      outsideRegion = (axis: "x" | "y", value: number) =>
        Boolean(region) &&
        (axis === "x"
          ? value < region!.xMin || value > region!.xMax
          : value < region!.yMin || value > region!.yMax),
      clipToRegion = (pad: number) => {
        if (!regionRect) return false;
        ctx.save();
        ctx.beginPath();
        ctx.rect(
          regionRect.left - pad,
          regionRect.top - pad,
          regionRect.right - regionRect.left + pad * 2,
          regionRect.bottom - regionRect.top + pad * 2,
        );
        ctx.clip();
        return true;
      };
    if (showGrid) {
      const clippedGrid = clipToRegion(0);
      ctx.strokeStyle = "#e7edf1";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (
        let x = Math.floor(minX / visibleXStep) * visibleXStep;
        x <= maxX;
        x += visibleXStep
      ) {
        const p = worldToScreen(x, 0, w, h);
        ctx.moveTo(p.x, 0);
        ctx.lineTo(p.x, h);
      }
      for (
        let y = Math.floor(minY / visibleYStep) * visibleYStep;
        y <= maxY;
        y += visibleYStep
      ) {
        const p = worldToScreen(0, y, w, h);
        ctx.moveTo(0, p.y);
        ctx.lineTo(w, p.y);
      }
      ctx.stroke();
      if (clippedGrid) ctx.restore();
    }
    const origin = worldToScreen(0, 0, w, h);
    if (showAxes) {
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(regionRect ? regionRect.left : 0, origin.y);
    ctx.lineTo(regionRect ? regionRect.right : w, origin.y);
    ctx.moveTo(origin.x, regionRect ? regionRect.top : 0);
    ctx.lineTo(origin.x, regionRect ? regionRect.bottom : h);
    ctx.stroke();
    ctx.fillStyle = "#334155";
    if (!region || region.xMax === Infinity) {
    ctx.beginPath();
    ctx.moveTo(w - 7, origin.y - 5);
    ctx.lineTo(w, origin.y);
    ctx.lineTo(w - 7, origin.y + 5);
    ctx.fill();
    }
    if (!region || region.yMax === Infinity) {
    ctx.beginPath();
    ctx.moveTo(origin.x - 5, 7);
    ctx.lineTo(origin.x, 0);
    ctx.lineTo(origin.x + 5, 7);
    ctx.fill();
    }
    ctx.font = `${12 * axisFontScale}px Arial`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (
      let x = Math.floor(minX / visibleXStep) * visibleXStep;
      x <= maxX;
      x += visibleXStep
    ) {
      if (Math.abs(x) < 1e-8 || outsideRegion("x", x)) continue;
      const p = worldToScreen(x, 0, w, h);
      ctx.beginPath();
      ctx.moveTo(p.x, origin.y - 4);
      ctx.lineTo(p.x, origin.y + 4);
      ctx.stroke();
      if (showNumbers && !customXLabels.size) ctx.fillText(String(round(x)), p.x, origin.y + 7);
    }
    if (showNumbers) customXLabels.forEach((label, x) => {
      if (x < minX || x > maxX || outsideRegion("x", x)) return;
      const p = worldToScreen(x, 0, w, h);
      ctx.beginPath(); ctx.moveTo(p.x, origin.y - 5); ctx.lineTo(p.x, origin.y + 5); ctx.stroke();
      ctx.fillText(label, p.x, origin.y + 7);
    });
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (
      let y = Math.floor(minY / visibleYStep) * visibleYStep;
      y <= maxY;
      y += visibleYStep
    ) {
      if (Math.abs(y) < 1e-8 || outsideRegion("y", y)) continue;
      const p = worldToScreen(0, y, w, h);
      ctx.beginPath();
      ctx.moveTo(origin.x - 4, p.y);
      ctx.lineTo(origin.x + 4, p.y);
      ctx.stroke();
      if (showNumbers && !customYLabels.size) ctx.fillText(String(round(y)), origin.x - 8, p.y);
    }
    if (showNumbers) customYLabels.forEach((label, y) => {
      if (y < minY || y > maxY || outsideRegion("y", y)) return;
      const p = worldToScreen(0, y, w, h);
      ctx.beginPath(); ctx.moveTo(origin.x - 5, p.y); ctx.lineTo(origin.x + 5, p.y); ctx.stroke();
      ctx.fillText(label, origin.x - 8, p.y);
    });
    ctx.font = `bold ${14 * axisFontScale}px Arial`;
    ctx.textAlign = "right";
    ctx.fillText(xAxisName || "x", (regionRect ? regionRect.right : w) - 12, Math.max(15 * axisFontScale, Math.min(h - 20 * axisFontScale, origin.y - 14 * axisFontScale)));
    ctx.textAlign = "left";
    ctx.fillText(yAxisName || "y", Math.max(12, Math.min(w - 90 * axisFontScale, origin.x + 10 + 8 * axisFontScale)), (regionRect ? regionRect.top : 0) + 12 * axisFontScale);
    }
    const clippedShapes = clipToQuadrants && clipToRegion(3);
    objects
      .filter((o): o is PolygonObject => o.type === "polygon" && !o.hidden)
      .forEach((o) => {
        const pts = polygonPoints(o);
        if (pts.length < 3) return;
        const screens = pts.map((p) => worldToScreen(p.x, p.y, w, h));
        ctx.save();
        ctx.strokeStyle = o.color;
        ctx.fillStyle = o.color + "24";
        ctx.lineWidth = o.strokeWidth + (o.id === selectedId ? 1.5 : 0);
        ctx.setLineDash(strokeDash(o.strokeStyle));
        ctx.beginPath();
        screens.forEach((p, i) =>
          i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y),
        );
        ctx.closePath();
        if (o.fill) ctx.fill();
        ctx.stroke();
        ctx.restore();
        if (o.showLengths)
          screens.forEach((p, i) => {
            const q = screens[(i + 1) % screens.length],
              a = pts[i],
              b = pts[(i + 1) % pts.length];
            drawLabel(
              ctx,
              String(round(distance(a, b))),
              (p.x + q.x) / 2,
              (p.y + q.y) / 2,
              o.color,
              o.id,
              `length-${i}`,
            );
          });
        const center = screens.reduce(
            (s, p) => ({
              x: s.x + p.x / screens.length,
              y: s.y + p.y / screens.length,
            }),
            { x: 0, y: 0 },
          ),
          labels = [];
        if (o.showPerimeter)
          labels.push(`p=${round(polygonPerimeter(pts))}`);
        if (o.showArea) labels.push(`s=${round(polygonArea(pts))}`);
        if (labels.length)
          drawLabel(ctx, labels.join(" · "), center.x, center.y, o.color, o.id, "summary");
        if (o.showAngles)
          pts.forEach((p, i) => {
            const screen = screens[i];
            drawLabel(
              ctx,
              `${round(polygonInteriorAngle(pts, i), 1)}°`,
              screen.x + 18,
              screen.y - 18,
              o.color,
              o.id,
              `angle-${i}`,
            );
          });
      });
    objects
      .filter((o): o is CircleObject => o.type === "circle" && !o.hidden)
      .forEach((o) => {
        const { center, r } = circleData(o),
          p = worldToScreen(center.x, center.y, w, h),
          rp = r * viewport.scale * gridStep / xTickStep,
          ry = r * viewport.scale * gridStep / yTickStep;
        ctx.save();
        ctx.strokeStyle = o.color;
        ctx.fillStyle = o.color + "20";
        ctx.lineWidth = o.strokeWidth + (o.id === selectedId ? 1.5 : 0);
        ctx.setLineDash(strokeDash(o.strokeStyle));
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, rp, ry, 0, 0, Math.PI * 2);
        if (o.fill) ctx.fill();
        ctx.stroke();
        ctx.restore();
        if (o.showCenter) {
          ctx.fillStyle = o.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
        if (o.showRadius || o.showDiameter) {
          ctx.save();
          ctx.strokeStyle = o.color;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(o.showDiameter ? p.x - rp : p.x, p.y);
          ctx.lineTo(p.x + rp, p.y);
          ctx.stroke();
          ctx.restore();
        }
        const labels = [];
        if (o.showRadius) labels.push(`r=${round(r)}`);
        if (o.showDiameter) labels.push(`d=${round(2 * r)}`);
        if (o.showCircumference) labels.push(`p=${round(2 * Math.PI * r)}`);
        if (o.showArea) labels.push(`s=${round(Math.PI * r * r)}`);
        if (labels.length)
          drawLabel(ctx, labels.join(" · "), p.x, p.y - ry - 18, o.color, o.id, "summary");
      });
    if (clippedShapes) ctx.restore();
    const sketches = objects.filter((o): o is SketchObject => o.type === "sketch" && !o.hidden);
    sketches.forEach((o) => {
      ctx.save();
      ctx.strokeStyle = o.color;
      ctx.lineWidth = o.strokeWidth + (selectedId === o.id ? 1.5 : 0);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.setLineDash(strokeDash(o.strokeStyle));
      ctx.beginPath();
      o.points.forEach((point, index) => {
        const screen = worldToScreen(point.x, point.y, w, h);
        if (index === 0) ctx.moveTo(screen.x, screen.y);
        else ctx.lineTo(screen.x, screen.y);
      });
      ctx.stroke();
      ctx.restore();
    });
    if (sketchPreview?.length) {
      ctx.save();
      ctx.strokeStyle = COLORS[1];
      ctx.lineWidth = 2.5;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      sketchPreview.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
      ctx.stroke();
      ctx.restore();
    }
    const clippedCurves = clipToQuadrants && clipToRegion(3);
    objects
      .filter((o): o is FunctionObject => o.type === "function" && !o.hidden)
      .forEach((o) => {
        let evaluate: (x: number) => number;
        try {
          evaluate = expressionEvaluator(o.expression).evaluate;
        } catch {
          return;
        }
        ctx.save();
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.strokeWidth + (o.id === selectedId ? 1.5 : 0);
        ctx.setLineDash(strokeDash(o.strokeStyle));
        ctx.beginPath();
        let drawing = false,
          label: Point | null = null,
          previousY = 0;
        for (let sx = 0; sx <= w; sx += 2) {
          const x = screenToWorld(sx, h / 2, w, h).x;
          if (
            !inFunctionDomain(x, o)
          ) {
            drawing = false;
            continue;
          }
          const y = evaluate(x),
            s = worldToScreen(x, y, w, h),
            valid =
              Number.isFinite(y) &&
              Number.isFinite(s.y) &&
              Math.abs(s.y) < h * 5;
          if (!valid || (drawing && Math.abs(s.y - previousY) > h * 1.5)) {
            drawing = false;
            continue;
          }
          if (!drawing) {
            ctx.moveTo(s.x, s.y);
            drawing = true;
          } else ctx.lineTo(s.x, s.y);
          previousY = s.y;
          if (!label && s.x > w * 0.58 && s.y > 40 && s.y < h - 40) label = s;
        }
        ctx.stroke();
        ctx.restore();
        if (o.showEquation && label)
          drawLabel(
            ctx,
            canvasEquation(o.expression),
            label.x,
            label.y,
            o.color,
            o.id,
            "equation",
          );
        for (const side of ["min", "max"] as const) {
          const x = side === "min" ? o.domainMin : o.domainMax;
          if (x === undefined) continue;
          const y = evaluate(x);
          if (!Number.isFinite(y)) continue;
          const s = worldToScreen(x, y, w, h),
            closed = side === "min" ? o.minClosed : o.maxClosed;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
          ctx.fillStyle = closed ? o.color : "#fff";
          ctx.fill();
          ctx.strokeStyle = o.color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      });
    objects
      .filter(
        (o): o is SegmentObject =>
          (o.type === "segment" || o.type === "line") && !o.hidden,
      )
      .forEach((o) => {
        const ep = segmentPoints(o),
          pa = worldToScreen(ep.a.x, ep.a.y, w, h),
          pb = worldToScreen(ep.b.x, ep.b.y, w, h);
        ctx.save();
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.strokeWidth + (o.id === selectedId ? 1.5 : 0);
        ctx.setLineDash(strokeDash(o.strokeStyle));
        ctx.beginPath();
        let a = pa,
          b = pb;
        if (o.type === "line") [a, b] = lineAcross(pa, pb, w, h);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
        const labels = [];
        if (o.showLength && o.type === "segment")
          labels.push(`d=${round(distance(ep.a, ep.b))}`);
        if (o.showSlope)
          labels.push(
            `m=${slope(ep.a, ep.b) === Infinity ? "לא מוגדר" : round(slope(ep.a, ep.b))}`,
          );
        if (o.showLabel && o.type === "line")
          labels.push(`${derivedObjectName(o, objects)}: ${lineEquation(ep.a, ep.b)}`);
        if (labels.length)
          drawLabel(
            ctx,
            labels.join(" · "),
            (a.x + b.x) / 2,
            (a.y + b.y) / 2,
            o.color,
            o.id,
            "measurement",
          );
      });
    if (clippedCurves) ctx.restore();
    objects
      .filter((o): o is AngleObject => o.type === "angle" && !o.hidden)
      .forEach((o) => {
        const a = pointById(o.aId),
          v = pointById(o.vertexId),
          c = pointById(o.cId);
        if (!a || !v || !c) return;
        const pa = worldToScreen(a.x, a.y, w, h),
          pv = worldToScreen(v.x, v.y, w, h),
          pc = worldToScreen(c.x, c.y, w, h);
        let start = Math.atan2(pa.y - pv.y, pa.x - pv.x),
          end = Math.atan2(pc.y - pv.y, pc.x - pv.x),
          delta = (end - start + Math.PI * 2) % (Math.PI * 2);
        if (delta > Math.PI) {
          [start, end] = [end, start];
          delta = Math.PI * 2 - delta;
        }
        ctx.save();
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.strokeWidth;
        ctx.setLineDash(strokeDash(o.strokeStyle));
        const degrees = angleDegrees(a, v, c),
          firstLength = Math.hypot(pa.x - pv.x, pa.y - pv.y),
          secondLength = Math.hypot(pc.x - pv.x, pc.y - pv.y),
          isRightAngle =
            firstLength > 0.001 &&
            secondLength > 0.001 &&
            Math.abs(degrees - 90) < 0.25;
        ctx.beginPath();
        if (isRightAngle) {
          const size = 23,
            firstUnit = {
              x: (pa.x - pv.x) / firstLength,
              y: (pa.y - pv.y) / firstLength,
            },
            secondUnit = {
              x: (pc.x - pv.x) / secondLength,
              y: (pc.y - pv.y) / secondLength,
            },
            firstCorner = {
              x: pv.x + firstUnit.x * size,
              y: pv.y + firstUnit.y * size,
            },
            outerCorner = {
              x: firstCorner.x + secondUnit.x * size,
              y: firstCorner.y + secondUnit.y * size,
            },
            secondCorner = {
              x: pv.x + secondUnit.x * size,
              y: pv.y + secondUnit.y * size,
            };
          ctx.moveTo(firstCorner.x, firstCorner.y);
          ctx.lineTo(outerCorner.x, outerCorner.y);
          ctx.lineTo(secondCorner.x, secondCorner.y);
        } else ctx.arc(pv.x, pv.y, 34, start, start + delta);
        ctx.stroke();
        ctx.restore();
        if (o.showMeasure) {
          const mid = start + delta / 2;
          drawLabel(
            ctx,
            `${round(degrees, 1)}°`,
            pv.x + Math.cos(mid) * 52,
            pv.y + Math.sin(mid) * 52,
            o.color,
            o.id,
            "measure",
          );
        }
      });
    objects
      .filter((o): o is PointObject => o.type === "point" && !o.hidden)
      .forEach((raw) => {
        const o = pointById(raw.id) ?? raw,
          p = worldToScreen(o.x, o.y, w, h);
        if (o.detached) return;
        if (o.guides) {
          ctx.save();
          ctx.setLineDash([5, 5]);
          ctx.strokeStyle = o.color + "88";
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x, origin.y);
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(origin.x, p.y);
          ctx.stroke();
          ctx.restore();
        }
        const r = o.id === selectedId ? 7 : 5,
          shape = o.shape ?? "circle";
        ctx.beginPath();
        if (shape === "square") ctx.rect(p.x - r * 0.9, p.y - r * 0.9, r * 1.8, r * 1.8);
        else if (shape === "diamond") {
          ctx.moveTo(p.x, p.y - r * 1.3);
          ctx.lineTo(p.x + r * 1.3, p.y);
          ctx.lineTo(p.x, p.y + r * 1.3);
          ctx.lineTo(p.x - r * 1.3, p.y);
          ctx.closePath();
        } else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        if (o.hollow) {
          ctx.fillStyle = "#fff";
          ctx.fill();
          ctx.strokeStyle = o.color;
          ctx.lineWidth = 2.2;
          ctx.stroke();
        } else {
          ctx.fillStyle = o.color;
          ctx.fill();
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        let label = "";
        if (o.showName) label += o.name;
        if (o.showCoords)
          label += (label ? " " : "") + `(${round(o.x)}, ${round(o.y)})`;
        if (label) {
          const offset = o.labelOffsets?.point ?? { x: 0, y: 0 },
            labelX = p.x + 10 + offset.x,
            labelY = p.y - 12 + offset.y;
          ctx.fillStyle = o.color;
          ctx.font = '600 15px "Latin Modern Math",serif';
          ctx.textAlign = "left";
          ctx.fillText(label, labelX, labelY);
          const metrics = ctx.measureText(label),
            width = Math.max(16, metrics.width);
          labelHitboxesRef.current.push({
            objectId: o.id,
            key: "point",
            anchorX: p.x + 10,
            anchorY: p.y - 12,
            x: labelX - 4,
            y: labelY - 16,
            width: width + 8,
            height: 22,
          });
        }
      });
    objects
      .filter((o): o is TextObject => o.type === "text" && !o.hidden)
      .forEach((o) => {
        const p = worldToScreen(o.x, o.y, w, h),
          lines = o.text.split("\n"),
          rtl = /[\u0590-\u05ff\u0600-\u06ff]/.test(o.text),
          lineHeight = Math.max(18, o.fontSize * 1.25);
        ctx.save();
        ctx.direction = rtl ? "rtl" : "ltr";
        ctx.textAlign = rtl ? "right" : "left";
        ctx.textBaseline = "top";
        ctx.fillStyle = o.color;
        ctx.font = `${o.bold ? 700 : 400} ${o.fontSize}px Arial, sans-serif`;
        const widths = lines.map((line) => ctx.measureText(line || " ").width),
          width = Math.max(12, ...widths),
          height = Math.max(lineHeight, lines.length * lineHeight),
          left = rtl ? p.x - width : p.x;
        lines.forEach((line, index) =>
          ctx.fillText(line || " ", p.x, p.y + index * lineHeight),
        );
        if (o.id === selectedId) {
          ctx.strokeStyle = "#0f766e";
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 4]);
          ctx.strokeRect(left - 6, p.y - 5, width + 12, height + 10);
        }
        textHitboxesRef.current.push({
          objectId: o.id,
          x: left - 8,
          y: p.y - 7,
          width: width + 16,
          height: height + 14,
        });
        ctx.restore();
      });
    if (intersectionCandidates.length) {
      intersectionCandidates.forEach((candidate, index) => {
        const p = worldToScreen(candidate.x, candidate.y, w, h);
        ctx.save();
        ctx.fillStyle = "rgba(220,38,38,.16)";
        ctx.strokeStyle = "#dc2626";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#dc2626";
        ctx.font = "700 12px Arial";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(index + 1), p.x, p.y);
        ctx.restore();
      });
    }
    if (
      pointer &&
      magneticTarget &&
      (tool === "point" || dragging?.kind === "point")
    ) {
      const p = worldToScreen(pointer.x, pointer.y, w, h);
      ctx.save();
      ctx.strokeStyle = "#087f78";
      ctx.fillStyle = "rgba(8,127,120,.12)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    if (polygonPending.length) {
      const points = polygonPending
        .map((id) => pointById(id))
        .filter((point): point is PointObject => Boolean(point));
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "#ea580c";
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((point, index) => {
        const p = worldToScreen(point.x, point.y, w, h);
        if (index === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      if (pointer) {
        const p = worldToScreen(pointer.x, pointer.y, w, h);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (graphPending.length) {
      const marked: Point[] = graphPending
        .map((id) => pointById(id))
        .filter((point): point is PointObject => Boolean(point));
      if (pointer) marked.push(pointer);
      const preview = graphThroughPoints(marked, graphInterpolation);
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = COLORS[1];
      ctx.lineWidth = 2;
      ctx.beginPath();
      preview.forEach((point, index) => {
        const p = worldToScreen(point.x, point.y, w, h);
        if (index === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.restore();
    }
    if (anglePending.length) {
      const points = anglePending
        .map((id) => pointById(id))
        .filter((point): point is PointObject => Boolean(point));
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "#7c3aed";
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((point, index) => {
        const p = worldToScreen(point.x, point.y, w, h);
        if (index === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      if (pointer) {
        const p = worldToScreen(pointer.x, pointer.y, w, h);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (pending && pointer) {
      const a = worldToScreen(pending.x, pending.y, w, h),
        b = worldToScreen(pointer.x, pointer.y, w, h);
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "#0f766e";
      ctx.beginPath();
      if (tool === "circle" || tool === "circleRadius") {
        const radius = distance(pending, pointer);
        ctx.ellipse(a.x, a.y, radius * viewport.scale * gridStep / xTickStep,
          radius * viewport.scale * gridStep / yTickStep, 0, 0, Math.PI * 2);
      } else {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      if (tool === "circle") {
        ctx.setLineDash([]);
        ctx.fillStyle = "#0f766e";
        ctx.beginPath();
        ctx.arc(b.x, b.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [
    circleData,
    anglePending,
    dragging,
    expressionEvaluator,
    gridStep,
    xTickStep,
    yTickStep,
    axisLabels,
    intersectionCandidates,
    magneticTarget,
    objects,
    pending,
    pointer,
    pointById,
    polygonPending,
    graphPending,
    graphInterpolation,
    axisFontScale,
    polygonPoints,
    screenToWorld,
    segmentPoints,
    selectedId,
    sketchPreview,
    showGrid,
    showAxes,
    showNumbers,
    quadrantView,
    clipToQuadrants,
    xAxisName,
    yAxisName,
    tool,
    viewport,
    worldToScreen,
  ]);
  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [draw]);

  const pointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      w: r.width,
      h: r.height,
    };
  };
  const snapWorld = (p: Point) =>
    snap
      ? {
          x: round(Math.round(p.x / (gridStep * xTickStep)) * gridStep * xTickStep, 4),
          y: round(Math.round(p.y / (gridStep * yTickStep)) * gridStep * yTickStep, 4),
        }
      : p;
  const nearestPoint = (sx: number, sy: number, w: number, h: number) =>
    objects
      .filter((o): o is PointObject => o.type === "point" && !o.hidden)
      .find((o) => {
        const p = pointById(o.id) ?? o,
          s = worldToScreen(p.x, p.y, w, h);
        return !p.detached && Math.hypot(s.x - sx, s.y - sy) < 13;
      });
  const distanceToSegment = (p: Point, a: Point, b: Point, extend = false) => {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = dx * dx + dy * dy;
    if (!len) return distance(p, a);
    const raw = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len,
      t = extend ? raw : Math.max(0, Math.min(1, raw));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  };
  const nearestObject = (sx: number, sy: number, w: number, h: number) => {
    const textBox = [...textHitboxesRef.current]
      .reverse()
      .find(
        (box) =>
          sx >= box.x &&
          sx <= box.x + box.width &&
          sy >= box.y &&
          sy <= box.y + box.height,
      );
    if (textBox)
      return objects.find((object) => object.id === textBox.objectId);
    const point = nearestPoint(sx, sy, w, h);
    if (point) return point;
    const world = screenToWorld(sx, sy, w, h);
    let best: MathObject | undefined,
      bestPx = 12;
    for (const o of [...objects].reverse()) {
      if (o.hidden) continue;
      let d = Infinity;
      if (o.type === "segment" || o.type === "line") {
        const ep = segmentPoints(o);
        d = distanceToSegment({ x: sx, y: sy }, worldToScreen(ep.a.x, ep.a.y, w, h), worldToScreen(ep.b.x, ep.b.y, w, h), o.type === "line");
      } else if (o.type === "sketch") {
        for (let i = 1; i < o.points.length; i += 1)
          d = Math.min(d, distanceToSegment({ x: sx, y: sy }, worldToScreen(o.points[i - 1].x, o.points[i - 1].y, w, h), worldToScreen(o.points[i].x, o.points[i].y, w, h)));
      } else if (o.type === "circle") {
        const c = circleData(o);
        const angle = Math.atan2(world.y - c.center.y, world.x - c.center.x);
        const point = pointOnCircle(c.center, c.r, angle);
        const screen = worldToScreen(point.x, point.y, w, h);
        d = Math.hypot(sx - screen.x, sy - screen.y);
      } else if (o.type === "polygon") {
        const pts = polygonPoints(o);
        pts.forEach(
          (p, i) =>
            (d = Math.min(
              d,
              distanceToSegment({ x: sx, y: sy }, worldToScreen(p.x, p.y, w, h), worldToScreen(pts[(i + 1) % pts.length].x, pts[(i + 1) % pts.length].y, w, h)),
            )),
        );
      } else if (o.type === "angle") {
        const a = pointById(o.aId),
          vertex = pointById(o.vertexId),
          c = pointById(o.cId);
        if (a && vertex && c) {
          const pa = worldToScreen(a.x, a.y, w, h),
            pv = worldToScreen(vertex.x, vertex.y, w, h),
            pc = worldToScreen(c.x, c.y, w, h);
          let start = Math.atan2(pa.y - pv.y, pa.x - pv.x),
            end = Math.atan2(pc.y - pv.y, pc.x - pv.x),
            delta = (end - start + Math.PI * 2) % (Math.PI * 2);
          if (delta > Math.PI) {
            [start, end] = [end, start];
            delta = Math.PI * 2 - delta;
          }
          const pointerAngle = Math.atan2(sy - pv.y, sx - pv.x),
            relative = (pointerAngle - start + Math.PI * 2) % (Math.PI * 2);
          if (relative <= delta + 0.12)
            d = Math.abs(Math.hypot(sx - pv.x, sy - pv.y) - 34);
        }
      } else if (o.type === "function") {
        try {
          const ev = expressionEvaluator(o.expression).evaluate;
          for (
            let x = world.x - 14 * xTickStep / (viewport.scale * gridStep);
            x <= world.x + 14 * xTickStep / (viewport.scale * gridStep);
            x += xTickStep / (viewport.scale * gridStep)
          )
            { if (!inFunctionDomain(x, o)) continue;
              const graph = worldToScreen(x, ev(x), w, h);
              d = Math.min(d, Math.hypot(graph.x - sx, graph.y - sy)); }
        } catch {}
      }
      if (d < bestPx) {
        best = o;
        bestPx = d;
      }
    }
    return best;
  };
  const linearReferenceAt = (
    hit: MathObject | undefined,
    world: Point,
  ): LinearReference | null => {
    if (!hit) return null;
    if (hit.type === "segment" || hit.type === "line") {
      const ends = segmentPoints(hit);
      return {
        sourceId: hit.id,
        name: derivedObjectName(hit, objects),
        a: ends.a,
        b: ends.b,
      };
    }
    if (hit.type !== "polygon") return null;
    const points = polygonPoints(hit);
    if (points.length < 2) return null;
    let bestIndex = 0,
      bestDistance = Infinity;
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length],
        candidateDistance = distanceToSegment(world, point, next);
      if (candidateDistance < bestDistance) {
        bestDistance = candidateDistance;
        bestIndex = index;
      }
    });
    const a = points[bestIndex],
      b = points[(bestIndex + 1) % points.length];
    return {
      sourceAId: a.id,
      sourceBId: b.id,
      name: `${a.name}${b.name}`,
      a,
      b,
    };
  };
  const magneticCandidate = (
    sx: number,
    sy: number,
    w: number,
    h: number,
    threshold = 22,
  ): { point: Point; name: string; objectId: string; distance: number } | null => {
    let best: {
      point: Point;
      name: string;
      objectId: string;
      distance: number;
    } | null = null;
    const consider = (point: Point, name: string, objectId: string, d: number) => {
      if (d <= threshold && (!best || d < best.distance))
        best = { point, name, objectId, distance: d };
    };
    for (const o of objects) {
      if (o.hidden) continue;
      if (o.type === "segment" || o.type === "line") {
        const ep = segmentPoints(o),
          a = worldToScreen(ep.a.x, ep.a.y, w, h),
          b = worldToScreen(ep.b.x, ep.b.y, w, h),
          dx = b.x - a.x,
          dy = b.y - a.y,
          len = dx * dx + dy * dy;
        if (!len) continue;
        const raw = ((sx - a.x) * dx + (sy - a.y) * dy) / len,
          t = o.type === "line" ? raw : Math.max(0, Math.min(1, raw)),
          screen = { x: a.x + t * dx, y: a.y + t * dy };
        consider(
          screenToWorld(screen.x, screen.y, w, h),
          o.name,
          o.id,
          Math.hypot(sx - screen.x, sy - screen.y),
        );
      } else if (o.type === "circle") {
        const c = circleData(o),
          world = screenToWorld(sx, sy, w, h),
          d = distance(c.center, world);
        if (d > 1e-9) {
          const point = {
              x: c.center.x + ((world.x - c.center.x) * c.r) / d,
              y: c.center.y + ((world.y - c.center.y) * c.r) / d,
            },
            screen = worldToScreen(point.x, point.y, w, h);
          consider(
            point,
            o.name,
            o.id,
            Math.hypot(sx - screen.x, sy - screen.y),
          );
        }
      } else if (o.type === "function") {
        try {
          const ev = expressionEvaluator(o.expression).evaluate;
          for (
            let screenX = Math.max(0, sx - threshold);
            screenX <= Math.min(w, sx + threshold);
            screenX++
          ) {
            const x = screenToWorld(screenX, sy, w, h).x;
            if (
              !inFunctionDomain(x, o)
            )
              continue;
            const y = ev(x),
              screen = worldToScreen(x, y, w, h);
            if (Number.isFinite(screen.y))
              consider(
                { x, y },
                o.name,
                o.id,
                Math.hypot(sx - screen.x, sy - screen.y),
              );
          }
        } catch {}
      } else if (o.type === "sketch") {
        const target = screenToWorld(sx, sy, w, h);
        const projection = projectToSketch(o.points, target, xTickStep, yTickStep);
        if (projection) consider(projection.point, o.name, o.id, projection.distance * viewport.scale * gridStep);
      }
    }
    return best;
  };
  const pointOnObject = (objectId: string, target: Point): ConstructionPoint | null => {
    const source = objects.find((o) => o.id === objectId && !o.hidden);
    if (!source) return null;
    if (source.type === "sketch") {
      const projection = projectToSketch(source.points, target, xTickStep, yTickStep);
      return projection && { ...projection.point, dependency: { kind: "onSketch", sourceId: source.id, segment: projection.segment, t: projection.t } };
    }
    if (source.type === "segment" || source.type === "line" || source.type === "polygon") {
      const edges = source.type === "polygon"
        ? source.pointIds.map((aId, index) => ({ aId, bId: source.pointIds[(index + 1) % source.pointIds.length] }))
        : [{ aId: source.aId, bId: source.bId }];
      const candidates = edges.map(({ aId, bId }) => {
        const ends = source.type === "polygon"
          ? { a: pointById(aId), b: pointById(bId) }
          : segmentPoints(source);
        if (!ends.a || !ends.b) return null;
        const dx = ends.b.x - ends.a.x, dy = ends.b.y - ends.a.y;
        const length = dx * dx + dy * dy;
        if (length < 1e-12) return null;
        const raw = ((target.x - ends.a.x) * dx + (target.y - ends.a.y) * dy) / length;
        const t = source.type === "line" ? raw : Math.max(0, Math.min(1, raw));
        const x = ends.a.x + t * dx, y = ends.a.y + t * dy;
        return { x, y, dependency: { kind: "onLine" as const, sourceId: source.id, aId, bId, t }, distance: distance(target, { x, y }) };
      }).filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);
      const closest = candidates.sort((a, b) => a.distance - b.distance)[0];
      return closest ? { x: closest.x, y: closest.y, dependency: closest.dependency } : null;
    }
    if (source.type === "circle") {
      const data = circleData(source), angle = Math.atan2(target.y - data.center.y, target.x - data.center.x);
      return { ...pointOnCircle(data.center, data.r, angle), dependency: { kind: "onCircle", sourceId: source.id, angle } };
    }
    if (source.type === "function") {
      if (!inFunctionDomain(target.x, source)) return null;
      try {
        const y = expressionEvaluator(source.expression).evaluate(target.x);
        if (Number.isFinite(y)) return { x: target.x, y, dependency: { kind: "function", functionId: source.id, x: target.x } };
      } catch {}
    }
    return null;
  };
  // Makes `object` pass through `target` by changing only free values: a circle's radius, or one end of a line.
  const adaptObjectThrough = (object: MathObject, target: Point, current: MathObject[], pivotHint: Point) => {
    const freePoint = (id?: string) => {
      const point = id ? current.find((o): o is PointObject => o.type === "point" && o.id === id) : undefined;
      return id ? (point && !point.dependency ? point : null) : undefined;
    };
    const movePoint = (id: string, to: Point) =>
      current.map((o) => (o.id === id && o.type === "point" ? { ...o, x: to.x, y: to.y } : o));
    if (object.type === "circle") {
      if (object.threePointIds) return null;
      const { center } = circleData(object),
        r = distance(center, target);
      if (r < 1e-9) return null;
      if (object.radius !== undefined)
        return current.map((o) => (o.id === object.id ? { ...object, radius: r } : o));
      const through = object.throughId ? pointById(object.throughId) : object.through;
      if (!through) return null;
      const length = distance(center, through),
        unit = length > 1e-9
          ? { x: (through.x - center.x) / length, y: (through.y - center.y) / length }
          : { x: 1, y: 0 },
        moved = { x: center.x + unit.x * r, y: center.y + unit.y * r };
      if (!object.throughId)
        return current.map((o) => (o.id === object.id ? { ...object, through: moved } : o));
      return freePoint(object.throughId) ? movePoint(object.throughId, moved) : null;
    }
    if (object.type === "segment" || object.type === "line") {
      if (object.construction) return null;
      const ends = segmentPoints(object),
        options = [
          { pivot: ends.a, mover: ends.b, moverId: object.bId, key: "b" as const },
          { pivot: ends.b, mover: ends.a, moverId: object.aId, key: "a" as const },
        ].sort((x, y) => distance(y.pivot, pivotHint) - distance(x.pivot, pivotHint));
      // Prefer rotating around the end that is farther from the intersection.
      for (const { pivot, mover, moverId, key } of options) {
        if (freePoint(moverId) === null) continue;
        const toTarget = distance(pivot, target),
          length = distance(pivot, mover);
        if (toTarget < 1e-9 || length < 1e-9) continue;
        const reach = object.type === "segment" ? Math.max(length, toTarget) : length,
          moved = {
            x: pivot.x + ((target.x - pivot.x) / toTarget) * reach,
            y: pivot.y + ((target.y - pivot.y) / toTarget) * reach,
          };
        return moverId
          ? movePoint(moverId, moved)
          : current.map((o) => (o.id === object.id ? { ...object, [key]: moved } : o));
      }
    }
    return null;
  };
  // Dragging an intersection point slides it along one object and adapts the other one to keep meeting it.
  const dragIntersectionPoint = (pointId: string, target: Point) => {
    const raw = objects.find((o): o is PointObject => o.type === "point" && o.id === pointId),
      dependency = raw?.dependency;
    if (!raw || dependency?.kind !== "intersection") return null;
    const first = objects.find((o) => o.id === dependency.firstId),
      second = objects.find((o) => o.id === dependency.secondId),
      current = pointById(pointId);
    if (!first || !second || !current || current.detached) return null;
    let best: { next: MathObject[]; distance: number } | null = null;
    for (const [guide, other] of [[first, second], [second, first]]) {
      const slid = pointOnObject(guide.id, target);
      if (!slid) continue;
      const adapted = adaptObjectThrough(other, slid, objects, current);
      if (!adapted) continue;
      const next = adapted.map((o) => (o.id === pointId && o.type === "point" ? { ...o, x: slid.x, y: slid.y } : o)),
        check = createGeometryResolver(next, expressionEvaluator).pointById(pointId);
      if (!check || check.detached || distance(check, slid) > 1e-6 * Math.max(1, Math.hypot(slid.x, slid.y))) continue;
      const score = distance(target, slid);
      if (!best || score < best.distance) best = { next, distance: score };
    }
    return best?.next ?? null;
  };
  const getOrCreatePoint = (cp: ConstructionPoint, current: MathObject[]) => {
    if (cp.pointId) return { id: cp.pointId, next: current };
    const p: PointObject = {
      id: uid(),
      type: "point",
      name: nextPointName(current),
      x: cp.x,
      y: cp.y,
      color: COLORS[0],
      showName: true,
      showCoords: false,
      guides: false,
      dependency: cp.dependency ?? (cp.functionId
        ? { kind: "function", functionId: cp.functionId, x: cp.x }
        : undefined),
    };
    return { id: p.id, next: [...current, p] };
  };
  const finishPointGraph = () => {
    if (graphPending.length < 2) {
      setFeedback("כדי ליצור גרף דרושות לפחות שתי נקודות");
      return;
    }
    const marked = graphPending
      .map((id) => pointById(id))
      .filter((point): point is PointObject => Boolean(point));
    const sketch: SketchObject = {
      id: uid(),
      type: "sketch",
      name: `גרף ${objects.filter((o) => o.type === "sketch").length + 1}`,
      points: graphThroughPoints(marked, graphInterpolation),
      pointIds: graphPending,
      interpolation: graphInterpolation,
      color: COLORS[1],
      strokeWidth: 2.5,
      strokeStyle: "solid",
    };
    pushObjects([...objects, sketch]);
    setGraphPending([]);
    setSelectedId(sketch.id);
    setOpenPropertiesId(sketch.id);
    setFeedback(null);
  };
  const finishPolygon = () => {
    if (polygonPending.length < 3) {
      setFeedback("כדי לסגור מצולע דרושות לפחות שלוש נקודות");
      return;
    }
    const polygonName = polygonPending
      .map((id) => objects.find((o) => o.type === "point" && o.id === id)?.name)
      .filter(Boolean)
      .join("");
    const p: PolygonObject = {
      id: uid(),
      type: "polygon",
      name: polygonName,
      pointIds: polygonPending,
      color: COLORS[4],
      fill: true,
      showLengths: false,
      showAngles: false,
      showPerimeter: false,
      showArea: false,
      strokeWidth: 2.5,
      strokeStyle: "solid",
    };
    pushObjects([...objects, p]);
    setPolygonPending([]);
    setSelectedId(p.id);
    setOpenPropertiesId(p.id);
    setTool("select");
  };

  const addIntersections = (
    first: MathObject,
    second: MathObject,
    collectOnly = false,
  ): Point[] => {
    const points = findIntersections(first, second, {
      centerX: viewport.centerX, pointById, segmentPoints, circleData, polygonPoints, expressionEvaluator,
    });
    if (collectOnly) return points;
    if (!points.length) {
      setFeedback("לא נמצאו נקודות חיתוך בין שני האובייקטים");
      return [];
    }
    if (points.length > 1) {
      setIntersectionCandidates(
        points.map((point) => ({
          ...point,
          sourceIds: [first.id, second.id] as [string, string],
        })),
      );
      setFeedback(
        `נמצאו ${points.length} נקודות חיתוך — לחצו על הנקודה הרצויה המסומנת באדום`,
      );
      return points;
    }
    let next = objects;
    const created: PointObject[] = points.map((p) => {
      const o: PointObject = {
        id: uid(),
        type: "point",
        name: nextPointName(next),
        x: p.x,
        y: p.y,
        color: COLORS[2],
        showName: true,
        showCoords: true,
        guides: false,
        dependency: { kind: "intersection", firstId: first.id, secondId: second.id },
      };
      next = [...next, o];
      return o;
    });
    pushObjects(next);
    setSelectedId(created[0].id);
    setOpenPropertiesId(created[0].id);
    setFeedback(`נוצרו ${created.length} נקודות חיתוך`);
    setObjectPending(null);
    return points;
  };

  const createAngleBisector = (
    aId: string,
    vertexId: string,
    cId: string,
    angleId?: string,
  ) => {
    const a = pointById(aId),
      vertex = pointById(vertexId),
      c = pointById(cId);
    if (!a || !vertex || !c || a.id === vertex.id || c.id === vertex.id || a.id === c.id) {
      setFeedback("חוצה זווית דורש שלוש נקודות שונות; הנקודה האמצעית היא הקודקוד");
      return false;
    }
    const firstLength = distance(a, vertex),
      secondLength = distance(c, vertex);
    if (firstLength < 1e-9 || secondLength < 1e-9) {
      setFeedback("לא ניתן ליצור חוצה לזווית שגודלה אפס");
      return false;
    }
    const firstUnit = {
        x: (a.x - vertex.x) / firstLength,
        y: (a.y - vertex.y) / firstLength,
      },
      secondUnit = {
        x: (c.x - vertex.x) / secondLength,
        y: (c.y - vertex.y) / secondLength,
      },
      direction = {
        x: firstUnit.x + secondUnit.x,
        y: firstUnit.y + secondUnit.y,
      };
    if (Math.hypot(direction.x, direction.y) < 1e-8) {
      setFeedback("שתי השוקיים נמצאות על ישר אחד ולכן אינן מגדירות חוצה פנימי יחיד");
      return false;
    }
    const line: SegmentObject = {
      id: uid(),
      type: "line",
      name: `חוצה זווית ${a.name}${vertex.name}${c.name}`,
      a: vertex,
      b: { x: vertex.x + direction.x, y: vertex.y + direction.y },
      aId: vertex.id,
      color: COLORS[3],
      showLength: false,
      showSlope: false,
      showLabel: false,
      strokeWidth: 2.5,
      strokeStyle: "dashed",
      construction: angleId
        ? { kind: "angleBisector", angleId }
        : { kind: "angleBisector", aId, vertexId, cId },
    };
    pushObjects([...objects, line]);
    setSelectedId(line.id);
    setOpenPropertiesId(line.id);
    setObjectPending(null);
    setAnglePending([]);
    setFeedback(null);
    setTool("select");
    return true;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pointerPos(e),
      magnet = magneticCandidate(p.x, p.y, p.w, p.h),
      rawWorld = screenToWorld(p.x, p.y, p.w, p.h),
      world = tool === "text" ? rawWorld : snapWorld(rawWorld),
      hitPoint = nearestPoint(p.x, p.y, p.w, p.h),
      hit = nearestObject(p.x, p.y, p.w, p.h),
      attached = !hitPoint && (tool === "point" || tool === "segment" || tool === "line" || tool === "polygon" || tool === "circle" || tool === "pointGraph")
        ? pointOnObject(hit?.id ?? magnet?.objectId ?? "", rawWorld)
        : null,
      cp: ConstructionPoint = hitPoint
        ? { ...hitPoint, pointId: hitPoint.id }
        : attached ?? { ...world };
    setMagneticTarget(attached ? magnet?.name ?? null : null);
    if (tool === "intersection" && intersectionCandidates.length) {
      const candidate = intersectionCandidates.find((item) => {
        const screen = worldToScreen(item.x, item.y, p.w, p.h);
        return Math.hypot(screen.x - p.x, screen.y - p.y) <= 18;
      });
      if (!candidate) {
        setFeedback("לחצו על אחת מנקודות החיתוך המסומנות באדום");
        return;
      }
      const created: PointObject = {
        id: uid(),
        type: "point",
        name: nextPointName(objects),
        x: candidate.x,
        y: candidate.y,
        color: COLORS[2],
        showName: true,
        showCoords: true,
        guides: false,
        dependency: { kind: "intersection", firstId: candidate.sourceIds[0], secondId: candidate.sourceIds[1] },
      };
      pushObjects([...objects, created]);
      setSelectedId(created.id);
      setOpenPropertiesId(created.id);
      setIntersectionCandidates([]);
      setObjectPending(null);
      setFeedback("נקודת החיתוך שנבחרה נוספה למישור");
      return;
    }
    if (tool === "pan" || e.button === 1 || e.altKey) {
      setDragging({
        kind: "pan",
        sx: e.clientX,
        sy: e.clientY,
        origin: viewport,
      });
      return;
    }
    if (tool === "sketch") {
      sketchRef.current = [{ x: p.x, y: p.y }];
      setSketchPreview([...sketchRef.current]);
      setDragging({ kind: "sketch", sx: p.x, sy: p.y, origin: viewport });
      setFeedback(null);
      return;
    }
    if (tool === "select") {
      const label = [...labelHitboxesRef.current]
        .reverse()
        .find(
          (box) =>
            p.x >= box.x - 5 &&
            p.x <= box.x + box.width + 5 &&
            p.y >= box.y - 5 &&
            p.y <= box.y + box.height + 5,
        );
      if (label) {
        const owner = objects.find((candidate) => candidate.id === label.objectId),
          startOffset = owner?.labelOffsets?.[label.key] ?? { x: 0, y: 0 };
        dragStartObjectsRef.current = objects;
        setSelectedId(label.objectId);
        setDragging({
          kind: "label",
          id: label.objectId,
          labelKey: label.key,
          startOffset,
          sx: e.clientX,
          sy: e.clientY,
          origin: viewport,
        });
        return;
      }
      if (hit) {
        setSelectedId(hit.id);
        setOpenPropertiesId(hit.id);
        if (
          hit.type === "point" &&
          (!hit.dependency || hit.dependency.kind !== "midpoint")
        ) {
          dragStartObjectsRef.current = objects;
          setDragging({
            kind: "point",
            id: hit.id,
            sx: e.clientX,
            sy: e.clientY,
            origin: viewport,
          });
        } else if (hit.type === "text") {
          dragStartObjectsRef.current = objects;
          setDragging({
            kind: "text",
            id: hit.id,
            sx: e.clientX,
            sy: e.clientY,
            origin: viewport,
          });
        } else if (hit.type === "sketch") {
          dragStartObjectsRef.current = objects;
          setDragging({ kind: "sketch", id: hit.id, sx: p.x, sy: p.y, origin: viewport });
        }
      } else {
        setSelectedId(null);
        setOpenPropertiesId(null);
        setDragging({
          kind: "pan",
          sx: e.clientX,
          sy: e.clientY,
          origin: viewport,
        });
      }
      return;
    }
    if (tool === "text") {
      const value = textDraft.trim();
      if (!value) {
        setFeedback("כתבו טקסט לפני שממקמים אותו במישור");
        return;
      }
      const textObject: TextObject = {
        id: uid(),
        type: "text",
        name: `טקסט ${objects.filter((o) => o.type === "text").length + 1}`,
        text: value,
        x: cp.x,
        y: cp.y,
        fontSize: textSize,
        bold: textBold,
        color: COLORS[5],
      };
      pushObjects([...objects, textObject]);
      setSelectedId(textObject.id);
      setOpenPropertiesId(textObject.id);
      setTool("select");
      setFeedback("הטקסט נוסף. אפשר לגרור אותו לכל מקום במישור");
      return;
    }
    if (tool === "point") {
      const o: PointObject = {
        id: uid(),
        type: "point",
        name: nextPointName(objects),
        x: cp.x,
        y: cp.y,
        color: COLORS[0],
        showName: true,
        showCoords: true,
        guides: false,
        dependency: cp.dependency ?? (cp.functionId
          ? { kind: "function", functionId: cp.functionId, x: cp.x }
          : undefined),
      };
      pushObjects([...objects, o]);
      setSelectedId(o.id);
      setOpenPropertiesId(o.id);
      return;
    }
    if (tool === "segment" || tool === "line") {
      if (!pending) {
        setPending(cp);
        return;
      }
      if (distance(pending, cp) < 1e-9) {
        setFeedback("בחרו נקודה שנייה שונה");
        return;
      }
      let next = objects;
      const a = getOrCreatePoint(pending, next);
      next = a.next;
      const b = getOrCreatePoint(cp, next);
      next = b.next;
      const pa = next.find(
          (o): o is PointObject => o.type === "point" && o.id === a.id,
        )!,
        pb = next.find(
          (o): o is PointObject => o.type === "point" && o.id === b.id,
        )!;
      const o: SegmentObject = {
        id: uid(),
        type: tool,
        name: `${pa.name}${pb.name}`,
        a: pa,
        b: pb,
        aId: a.id,
        bId: b.id,
        color: COLORS[1],
        showLength: false,
        showSlope: false,
        showLabel: false,
        strokeWidth: 2.5,
        strokeStyle: "solid",
      };
      pushObjects([...next, o]);
      setPending(null);
      setSelectedId(o.id);
      setOpenPropertiesId(o.id);
      return;
    }
    if (tool === "angle") {
      if (!hitPoint) {
        setFeedback("בחרו שלוש נקודות קיימות; הנקודה השנייה היא הקודקוד");
        return;
      }
      if (anglePending.includes(hitPoint.id)) {
        setFeedback("יש לבחור שלוש נקודות שונות");
        return;
      }
      const next = [...anglePending, hitPoint.id];
      if (next.length < 3) {
        setAnglePending(next);
        setFeedback(
          next.length === 1
            ? "בחרו את קודקוד הזווית"
            : "בחרו את הנקודה השלישית",
        );
        return;
      }
      const [aId, vertexId, cId] = next,
        a = pointById(aId)!,
        v = pointById(vertexId)!,
        c = pointById(cId)!,
        o: AngleObject = {
          id: uid(),
          type: "angle",
          name: `∠${a.name}${v.name}${c.name}`,
          aId,
          vertexId,
          cId,
          color: COLORS[3],
          showMeasure: true,
          strokeWidth: 2.5,
          strokeStyle: "solid",
        };
      pushObjects([...objects, o]);
      setAnglePending([]);
      setSelectedId(o.id);
      setOpenPropertiesId(o.id);
      setFeedback(null);
      return;
    }
    if (tool === "pointGraph") {
      let next = objects,
        id = hitPoint?.id;
      if (!id) {
        const made = getOrCreatePoint(cp, next);
        id = made.id;
        next = made.next;
        if (next !== objects) setObjects(next);
      }
      if (graphPending.length >= 2 && id === graphPending.at(-1)) {
        finishPointGraph();
        return;
      }
      if (graphPending.includes(id)) {
        setFeedback("הנקודה כבר שייכת לגרף");
        return;
      }
      setGraphPending([...graphPending, id]);
      setFeedback(
        graphPending.length < 1
          ? "המשיכו לסמן נקודות"
          : "לסיום לחצו שוב על הנקודה האחרונה או על ‘סיום הגרף’",
      );
      return;
    }
    if (tool === "polygon") {
      let next = objects,
        id = hitPoint?.id;
      if (!id) {
        const made = getOrCreatePoint(cp, next);
        id = made.id;
        next = made.next;
        if (next !== objects) setObjects(next);
      }
      if (polygonPending.length >= 3 && id === polygonPending[0]) {
        setObjects(objects);
        finishPolygon();
        return;
      }
      if (polygonPending.includes(id)) {
        setFeedback("הנקודה כבר שייכת למצולע");
        return;
      }
      setPolygonPending([...polygonPending, id]);
      setFeedback(
        polygonPending.length < 2
          ? "המשיכו לבחור קודקודים"
          : "לחצו על הנקודה הראשונה או על ‘סיום מצולע’",
      );
      return;
    }
    if (tool === "circle" || tool === "circleRadius") {
      if (!pending) {
        const center = getOrCreatePoint(cp, objects),
          centerPoint = center.next.find(
            (candidate): candidate is PointObject =>
              candidate.type === "point" && candidate.id === center.id,
          )!;
        if (center.next !== objects) pushObjects(center.next);
        setPending({ ...centerPoint, pointId: center.id });
        if (tool === "circleRadius") {
          setRadiusInput(String(gridStep));
          setRadiusDialogOpen(true);
          setFeedback(null);
        } else setFeedback("בחרו נקודה על המעגל");
        return;
      }
      if (tool === "circleRadius") return;
      const center = getOrCreatePoint(pending, objects),
        through = getOrCreatePoint(cp, center.next);
      if (distance(pending, cp) < 1e-9) {
        setFeedback("הנקודה שעל המעגל חייבת להיות שונה מנקודת המרכז");
        return;
      }
      const o: CircleObject = {
        id: uid(),
        type: "circle",
        name: `מעגל ${center.next.find((x) => x.type === "point" && x.id === center.id)?.name ?? ""}`,
        center: pending,
        centerId: center.id,
        through: cp,
        throughId: through?.id,
        color: COLORS[5],
        fill: false,
        showCenter: true,
        showRadius: false,
        showDiameter: false,
        showCircumference: false,
        showArea: false,
        strokeWidth: 2.5,
        strokeStyle: "solid",
      };
      pushObjects([...through.next, o]);
      setPending(null);
      setSelectedId(o.id);
      setOpenPropertiesId(o.id);
      setFeedback(null);
      return;
    }
    if (tool === "circleThree") {
      const chosen = getOrCreatePoint(cp, objects);
      if (anglePending.includes(chosen.id)) {
        setFeedback("יש לבחור שלוש נקודות שונות");
        return;
      }
      const next = [...anglePending, chosen.id];
      if (next.length < 3) {
        if (chosen.next !== objects) pushObjects(chosen.next);
        setAnglePending(next);
        setFeedback(`נבחרו ${next.length} מתוך 3 נקודות — אפשר לבחור נקודה קיימת או ללחוץ במקום חדש`);
        return;
      }
      const [a, b, c] = next.map((id) => pointById(id) ?? chosen.next.find((o): o is PointObject => o.type === "point" && o.id === id)!);
      const data = circumcircle(a, b, c);
      if (!data) {
        setAnglePending([]);
        setFeedback("שלוש הנקודות נמצאות על ישר אחד ולכן אינן מגדירות מעגל");
        return;
      }
      const o: CircleObject = {
        id: uid(),
        type: "circle",
        name: `מעגל ${a.name}${b.name}${c.name}`,
        center: data.center,
        radius: data.r,
        threePointIds: [next[0], next[1], next[2]],
        color: COLORS[5],
        fill: false,
        showCenter: true,
        showRadius: false,
        showDiameter: false,
        showCircumference: false,
        showArea: false,
        strokeWidth: 2.5,
        strokeStyle: "solid",
      };
      pushObjects([...chosen.next, o]);
      setAnglePending([]);
      setSelectedId(o.id);
      setOpenPropertiesId(o.id);
      setTool("select");
      setFeedback(null);
      return;
    }
    if (tool === "midpoint" || tool === "perpendicularBisector") {
      const reference = linearReferenceAt(hit, world);
      if (!reference) {
        setFeedback("בחרו קטע, ישר או צלע של מצולע");
        return;
      }
      const sourceAId = reference.sourceAId ??
          (hit && (hit.type === "segment" || hit.type === "line") ? hit.aId : undefined),
        sourceBId = reference.sourceBId ??
          (hit && (hit.type === "segment" || hit.type === "line") ? hit.bId : undefined);
      if (!sourceAId || !sourceBId) {
        setFeedback("הבנייה דורשת אובייקט המחובר לשתי נקודות");
        return;
      }
      const m: PointObject = {
        id: uid(),
        type: "point",
        name: nextPointName(objects),
        ...midpoint(reference.a, reference.b),
        dependency: { kind: "midpoint", aId: sourceAId, bId: sourceBId },
        color: COLORS[0],
        showName: true,
        showCoords: true,
        guides: false,
      };
      let next: MathObject[] = [...objects, m];
      if (tool === "perpendicularBisector") {
        const l: SegmentObject = {
          id: uid(),
          type: "line",
          name: `אנך אמצעי ל־${reference.name}`,
          a: m,
          b: {
            x: m.x - (reference.b.y - reference.a.y),
            y: m.y + (reference.b.x - reference.a.x),
          },
          aId: m.id,
          color: COLORS[6],
          showLength: false,
          showSlope: false,
          showLabel: false,
          strokeWidth: 2.5,
          strokeStyle: "dashed",
          construction: {
            kind: "perpendicular",
            sourceId: reference.sourceId,
            sourceAId: reference.sourceAId,
            sourceBId: reference.sourceBId,
            throughId: m.id,
          },
        };
        next.push(l);
        setSelectedId(l.id);
        setOpenPropertiesId(l.id);
      } else {
        setSelectedId(m.id);
        setOpenPropertiesId(m.id);
      }
      pushObjects(next);
      setTool("select");
      return;
    }
    if (tool === "parallel" || tool === "perpendicular") {
      if (!linearPending) {
        const reference = linearReferenceAt(hit, world);
        if (!reference) {
          setFeedback("תחילה בחרו ישר, קטע או צלע של מצולע");
          return;
        }
        setLinearPending(reference);
        setFeedback("כעת בחרו נקודה שהישר יעבור דרכה");
        return;
      }
      const throughResult = hitPoint
          ? { id: hitPoint.id, next: objects, point: hitPoint }
          : (() => {
              const created = getOrCreatePoint(cp, objects),
                point = created.next.find(
                  (candidate): candidate is PointObject =>
                    candidate.type === "point" && candidate.id === created.id,
                )!;
              return { id: created.id, next: created.next, point };
        })(),
        throughPoint = throughResult.point,
        dx = linearPending.b.x - linearPending.a.x,
        dy = linearPending.b.y - linearPending.a.y,
        v = tool === "parallel" ? { x: dx, y: dy } : { x: -dy, y: dx },
        o: SegmentObject = {
          id: uid(),
          type: "line",
          name:
            tool === "parallel"
              ? `מקביל ל־${linearPending.name}`
              : `מאונך ל־${linearPending.name}`,
          a: throughPoint,
          b: { x: throughPoint.x + v.x, y: throughPoint.y + v.y },
          aId: throughPoint.id,
          color: COLORS[6],
          showLength: false,
          showSlope: false,
          showLabel: false,
          strokeWidth: 2.5,
          strokeStyle: "solid",
          construction: {
            kind: tool,
            sourceId: linearPending.sourceId,
            sourceAId: linearPending.sourceAId,
            sourceBId: linearPending.sourceBId,
            throughId: throughPoint.id,
          },
        };
      pushObjects([...throughResult.next, o]);
      setLinearPending(null);
      setSelectedId(o.id);
      setOpenPropertiesId(o.id);
      setTool("select");
      return;
    }
    if (tool === "median") {
      if (!objectPending) {
        if (!hit || hit.type !== "polygon" || hit.pointIds.length !== 3) {
          setFeedback("תחילה בחרו משולש");
          return;
        }
        setObjectPending(hit.id);
        setFeedback("כעת בחרו את קודקוד התיכון");
        return;
      }
      const poly = objects.find(
        (o): o is PolygonObject =>
          o.type === "polygon" && o.id === objectPending,
      );
      if (!poly || !hitPoint || !poly.pointIds.includes(hitPoint.id)) {
        setFeedback("בחרו קודקוד של המשולש");
        return;
      }
      const other = poly.pointIds.filter((id) => id !== hitPoint.id),
        a = pointById(other[0])!,
        b = pointById(other[1])!,
        m: PointObject = {
          id: uid(),
          type: "point",
          name: nextPointName(objects),
          ...midpoint(a, b),
          dependency: { kind: "midpoint", aId: a.id, bId: b.id },
          color: COLORS[0],
          showName: true,
          showCoords: false,
          guides: false,
        },
        seg: SegmentObject = {
          id: uid(),
          type: "segment",
          name: `תיכון מ־${hitPoint.name}`,
          a: hitPoint,
          b: m,
          aId: hitPoint.id,
          bId: m.id,
          color: COLORS[7],
          showLength: false,
          showSlope: false,
          showLabel: false,
          strokeWidth: 2.5,
          strokeStyle: "dashed",
          construction: {
            kind: "median",
            polygonId: poly.id,
            vertexId: hitPoint.id,
          },
        };
      pushObjects([...objects, m, seg]);
      setObjectPending(null);
      setSelectedId(seg.id);
      setOpenPropertiesId(seg.id);
      setTool("select");
      return;
    }
    if (tool === "angleBisector") {
      if (hit?.type === "angle") {
        createAngleBisector(hit.aId, hit.vertexId, hit.cId, hit.id);
        return;
      }
      if (anglePending.length) {
        if (!hitPoint) {
          setFeedback(
            anglePending.length === 1
              ? "בחרו את הקודקוד כנקודה שנייה"
              : "בחרו נקודה שלישית על השוק השנייה",
          );
          return;
        }
        if (anglePending.includes(hitPoint.id)) {
          setFeedback("יש לבחור שלוש נקודות שונות");
          return;
        }
        const next = [...anglePending, hitPoint.id];
        if (next.length < 3) {
          setAnglePending(next);
          setFeedback("כעת בחרו נקודה על השוק השנייה");
          return;
        }
        createAngleBisector(next[0], next[1], next[2]);
        return;
      }
      if (!objectPending && hitPoint) {
        setAnglePending([hitPoint.id]);
        setFeedback("בחרו את קודקוד הזווית כנקודה השנייה");
        return;
      }
      if (!objectPending) {
        if (!hit || (hit.type !== "segment" && hit.type !== "line") || !hit.aId || !hit.bId) {
          setFeedback("בחרו זווית קיימת, שלוש נקודות, או שוק של הזווית");
          return;
        }
        setObjectPending(hit.id);
        setFeedback("כעת בחרו את הקודקוד שעל השוק");
        return;
      }
      const first = objects.find(
        (candidate): candidate is SegmentObject =>
          (candidate.type === "segment" || candidate.type === "line") &&
          candidate.id === objectPending,
      );
      if (!first?.aId || !first.bId) {
        setFeedback("השוק הראשונה חייבת להיות מחוברת לשתי נקודות");
        return;
      }
      if (hitPoint && [first.aId, first.bId].includes(hitPoint.id)) {
        const vertexId = hitPoint.id,
          firstOtherId = first.aId === vertexId ? first.bId : first.aId,
          connectedSides = objects.filter(
            (candidate): candidate is SegmentObject =>
              (candidate.type === "segment" || candidate.type === "line") &&
              candidate.id !== first.id &&
              Boolean(candidate.aId && candidate.bId) &&
              [candidate.aId, candidate.bId].includes(vertexId),
          );
        if (connectedSides.length === 1) {
          const second = connectedSides[0],
            secondOtherId = second.aId === vertexId ? second.bId! : second.aId!;
          createAngleBisector(firstOtherId, vertexId, secondOtherId);
        } else {
          setAnglePending([firstOtherId, vertexId]);
          setFeedback(
            connectedSides.length
              ? "יש כמה שוקיים אפשריות — בחרו נקודה על השוק הרצויה"
              : "בחרו נקודה שלישית על השוק השנייה",
          );
        }
        return;
      }
      setFeedback("בחרו את הקודקוד שהוא אחד מקצות השוק הראשונה");
      return;
    }
    if (tool === "intersection") {
      if (!hit) {
        setFeedback("בחרו אובייקט ראשון");
        return;
      }
      if (!objectPending) {
        setObjectPending(hit.id);
        setFeedback("כעת בחרו אובייקט שני");
        return;
      }
      const first = objects.find((o) => o.id === objectPending);
      if (first && first.id !== hit.id) addIntersections(first, hit);
      else setFeedback("בחרו אובייקט אחר");
      return;
    }
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = pointerPos(e),
      magnet = magneticCandidate(
        p.x,
        p.y,
        p.w,
        p.h,
        dragging?.kind === "point" ? 27 : 22,
      ),
      world =
        dragging?.kind === "text"
          ? screenToWorld(p.x, p.y, p.w, p.h)
          : !dragging && (tool === "point" || tool === "segment" || tool === "line" || tool === "polygon" || tool === "circle" || tool === "pointGraph") && magnet
            ? magnet.point
          : snapWorld(screenToWorld(p.x, p.y, p.w, p.h));
    if (dragging?.kind === "sketch") {
      if (dragging.id) {
        const dx = (p.x - dragging.sx) * xTickStep / (viewport.scale * gridStep);
        const dy = -(p.y - dragging.sy) * yTickStep / (viewport.scale * gridStep);
        const original = dragStartObjectsRef.current?.find((o): o is SketchObject => o.id === dragging.id && o.type === "sketch");
        if (original?.pointIds) {
          // A graph through points moves together with its free points.
          const moved = new Set(original.pointIds);
          setObjects((current) => current.map((o) => {
            const start = dragStartObjectsRef.current?.find((s) => s.id === o.id);
            return moved.has(o.id) && o.type === "point" && !o.dependency && start?.type === "point" ? { ...o, x: start.x + dx, y: start.y + dy } : o;
          }));
        } else if (original) setObjects((current) => current.map((o) => o.id === original.id ? { ...original, points: original.points.map((v) => ({ x: v.x + dx, y: v.y + dy })) } : o));
      } else if (sketchRef.current) {
        const last = sketchRef.current[sketchRef.current.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) {
          sketchRef.current.push({ x: p.x, y: p.y });
          setSketchPreview([...sketchRef.current]);
        }
      }
      return;
    }
    setMagneticTarget(!dragging && magnet ? magnet.name : null);
    setPointer(world);
    if (!dragging) return;
    if (dragging.kind === "pan") {
      setMagneticTarget(null);
      setViewport({
        ...dragging.origin,
        centerX:
          dragging.origin.centerX -
          (e.clientX - dragging.sx) * xTickStep / (dragging.origin.scale * gridStep),
        centerY:
          dragging.origin.centerY +
          (e.clientY - dragging.sy) * yTickStep / (dragging.origin.scale * gridStep),
      });
    } else if (
      dragging.kind === "label" &&
      dragging.id &&
      dragging.labelKey &&
      dragging.startOffset
    ) {
      const raw = {
          x: dragging.startOffset.x + e.clientX - dragging.sx,
          y: dragging.startOffset.y + e.clientY - dragging.sy,
        },
        length = Math.hypot(raw.x, raw.y),
        limited =
          length > 90
            ? { x: (raw.x * 90) / length, y: (raw.y * 90) / length }
            : raw;
      setObjects((current) =>
        current.map((object) =>
          object.id === dragging.id
            ? {
                ...object,
                labelOffsets: {
                  ...object.labelOffsets,
                  [dragging.labelKey!]: limited,
                },
              }
            : object,
        ),
      );
      setMagneticTarget(null);
    } else if (
      dragging.id &&
      objects.some((o) => o.id === dragging.id && o.type === "point" && o.dependency?.kind === "intersection")
    ) {
      const next = dragIntersectionPoint(dragging.id, screenToWorld(p.x, p.y, p.w, p.h));
      if (next) setObjects(next);
    } else if (dragging.id)
      setObjects((os) =>
        os.map((o) =>
          o.id === dragging.id && o.type === "point"
            ? o.dependency?.kind === "function"
              ? {
                  ...o,
                  x: world.x,
                  y: world.y,
                  dependency: { ...o.dependency, x: world.x },
                }
              : o.dependency?.kind === "onLine" || o.dependency?.kind === "onCircle" || o.dependency?.kind === "onSketch"
                ? (() => {
                    const constrained = pointOnObject(o.dependency.sourceId, screenToWorld(p.x, p.y, p.w, p.h));
                    return constrained ? { ...o, x: constrained.x, y: constrained.y, dependency: constrained.dependency } : o;
                  })()
              : { ...o, x: world.x, y: world.y }
            : o.id === dragging.id && o.type === "text"
              ? { ...o, x: world.x, y: world.y }
              : o,
        ),
      );
  };
  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragging?.kind === "sketch" && !dragging.id && sketchRef.current) {
      const raw = sketchRef.current;
      const size = pointerPos(e);
      if (raw.length >= 2 && Math.hypot(raw.at(-1)!.x - raw[0].x, raw.at(-1)!.y - raw[0].y) + raw.length > 6) {
        const smoothed = beautifySketch(raw);
        const sketch: SketchObject = { id: uid(), type: "sketch", name: `שרטוט ${objects.filter((o) => o.type === "sketch").length + 1}`, points: smoothed.map((point) => screenToWorld(point.x, point.y, size.w, size.h)), color: COLORS[1], strokeWidth: 2.5, strokeStyle: "solid" };
        pushObjects([...objects, sketch]);
        setSelectedId(sketch.id);
      }
      sketchRef.current = null;
      setSketchPreview(null);
    }
    if (
      (dragging?.kind === "point" ||
        dragging?.kind === "label" ||
        dragging?.kind === "text" || dragging?.kind === "sketch" && Boolean(dragging.id)) &&
      dragStartObjectsRef.current
    ) {
      setHistory((h) => [...h.slice(-49), dragStartObjectsRef.current!]);
      setFuture([]);
    }
    dragStartObjectsRef.current = null;
    setDragging(null);
    setMagneticTarget(null);
  };

  const saveEquation = () => {
    const raw = keyboardFieldRef.current?.getValue("ascii-math") || equation;
    let parsed: {
      normalized: string;
      declaredName?: string;
      evaluate: (x: number) => number;
    };
    try {
      parsed = expressionEvaluator(raw);
    } catch {
      setFeedback(
        "לא הצלחתי לקרוא את הפונקציה. אפשר לכתוב y= או f(x)=, ובדקו שכל משתנה קיבל מחוון.",
      );
      return;
    }
    const editing = objects.find(
        (o): o is FunctionObject =>
          o.type === "function" && o.id === editingFunctionId,
      ),
      detectedKind: FunctionKind = valuesAreLinear(parsed.evaluate)
        ? "linear"
        : valuesAreQuadratic(parsed.evaluate)
          ? "quadratic"
          : "general",
      requestedKind = mode === "linear" ? "linear" : detectedKind,
      latex =
        keyboardFieldRef.current?.value || equationLatex || parsed.normalized;
    if (requestedKind === "linear" && !valuesAreLinear(parsed.evaluate)) {
      setFeedback("נבחרה פונקציה קווית, אך הביטוי אינו מהצורה y = mx + b");
      return;
    }
    if (requestedKind === "quadratic" && !valuesAreQuadratic(parsed.evaluate)) {
      setFeedback(
        "נבחרה פונקציה ריבועית, אך הביטוי אינו מתאר פרבולה ממעלה שנייה",
      );
      return;
    }
    if (editing) {
      const nextName = parsed.declaredName ?? editing.name;
      if (
        objects.some(
          (candidate) =>
            candidate.type === "function" &&
            candidate.id !== editing.id &&
            candidate.name === nextName,
        )
      ) {
        setFeedback(`כבר קיימת פונקציה בשם ${nextName}`);
        return;
      }
      pushObjects(
        objects.map((o) =>
          o.id === editing.id
            ? {
                ...o,
                name: nextName,
                expression: parsed.normalized,
                latex,
                functionKind: requestedKind,
              }
            : o,
        ),
      );
      setKeyboardOpen(false);
      setEditingFunctionId(null);
      return;
    }
    const used = new Set(
        objects
          .filter((o): o is FunctionObject => o.type === "function")
          .map((o) => o.name),
      ),
      name = parsed.declaredName ??
        (["f", "g", "h", "p", "q", "r"].find((n) => !used.has(n)) ??
          `f${used.size + 1}`),
      o: FunctionObject = {
        id: uid(),
        type: "function",
        name,
        expression: parsed.normalized,
        latex,
        functionKind: requestedKind,
        color: COLORS[2],
        showEquation: true,
        showTable: false,
        strokeWidth: 2.5,
        strokeStyle: "solid",
        minClosed: true,
        maxClosed: true,
      };
    if (used.has(name)) {
      setFeedback(`כבר קיימת פונקציה בשם ${name}`);
      return;
    }
    pushObjects([...objects, o]);
    setSelectedId(o.id);
    setOpenPropertiesId(o.id);
    setEquation(parsed.normalized);
    setEquationLatex(latex);
    setFunctionKind(requestedKind);
    setKeyboardOpen(false);
  };
  const addSlider = () => {
    const name = sliderName.trim().toLowerCase();
    if (!/^[a-wz]$/.test(name) || name === "x") {
      setFeedback("שם מחוון צריך להיות אות אנגלית אחת שאינה x");
      return;
    }
    if (objects.some((o) => o.type === "slider" && o.name === name)) {
      setFeedback(`כבר קיים מחוון בשם ${name}`);
      return;
    }
    if (sliderMax <= sliderMin || sliderStep <= 0) {
      setFeedback("טווח המחוון או גודל הצעד אינם תקינים");
      return;
    }
    const o: SliderObject = {
      id: uid(),
      type: "slider",
      name,
      value: Math.max(sliderMin, Math.min(sliderMax, sliderValue)),
      min: sliderMin,
      max: sliderMax,
      step: sliderStep,
      color: COLORS[8],
      showOnCanvas: false,
    };
    pushObjects([...objects, o]);
    setSelectedId(o.id);
    setOpenPropertiesId(o.id);
    setSliderName(
      name === "z" ? "a" : String.fromCharCode(name.charCodeAt(0) + 1),
    );
    setFeedback(`המחוון ${name} נוסף. אפשר להשתמש בו כעת בפונקציה`);
  };
  const createCircleFromRadius = () => {
    const radius = Number(radiusInput);
    if (!pending || !Number.isFinite(radius) || radius <= 0) {
      setFeedback("יש להזין רדיוס חיובי");
      return;
    }
    const center = getOrCreatePoint(pending, objects),
      centerName = center.next.find(
        (candidate) => candidate.type === "point" && candidate.id === center.id,
      )?.name,
      circle: CircleObject = {
        id: uid(),
        type: "circle",
        name: `מעגל ${centerName ?? ""}`,
        center: pending,
        centerId: center.id,
        radius,
        color: COLORS[5],
        fill: false,
        showCenter: true,
        showRadius: false,
        showDiameter: false,
        showCircumference: false,
        showArea: false,
        strokeWidth: 2.5,
        strokeStyle: "solid",
      };
    pushObjects([...center.next, circle]);
    setPending(null);
    setRadiusDialogOpen(false);
    setSelectedId(circle.id);
    setOpenPropertiesId(circle.id);
    setTool("select");
    setFeedback(null);
  };
  const updateSelected = (patch: Record<string, unknown>) => {
    if (selected)
      pushObjects(
        objects.map((o) =>
          o.id === selected.id ? ({ ...o, ...patch } as MathObject) : o,
        ),
      );
  };
  const renameSelected = (name: string) => {
    const value = name.trim();
    if (!selected || !value) return;
    if (
      selected.type === "slider" &&
      (!/^[a-wz]$/i.test(value) || value.toLowerCase() === "x")
    ) {
      setFeedback("שם מחוון צריך להיות אות אנגלית אחת שאינה x");
      return;
    }
    if (
      objects.some(
        (o) =>
          o.id !== selected.id && o.name.toLowerCase() === value.toLowerCase(),
      )
    ) {
      setFeedback("כבר קיים אובייקט בשם הזה");
      return;
    }
    const nextName = selected.type === "slider" ? value.toLowerCase() : value;
    const oldSliderName = selected.type === "slider" ? selected.name : null;
    const renamed = objects.map((o) => {
        if (o.id === selected.id)
          return { ...o, name: nextName } as MathObject;
        if (o.type === "function" && oldSliderName) {
          return {
            ...o,
            expression: renameMathVariable(o.expression, oldSliderName, nextName),
            latex: renameMathVariable(o.latex, oldSliderName, nextName),
          };
        }
        return o;
      }),
      synchronized = renamed.map((object) =>
        hasDerivedName(object)
          ? ({
              ...object,
              name: derivedObjectName(object, renamed),
            } as MathObject)
          : object,
      );
    pushObjects(synchronized);
  };
  const removeSelected = () => {
    if (!selected) return;
    if (
      selected.type === "slider" &&
      objects.some(
        (o) =>
          o.type === "function" &&
          expressionEvaluator(o.expression).usedVariables.has(selected.name),
      )
    ) {
      setFeedback(
        `אי אפשר למחוק את המחוון ${selected.name} כל עוד פונקציה משתמשת בו`,
      );
      return;
    }
    const ids = new Set([selected.id]);
    let changed = true;
    while (changed) {
      changed = false;
      objects.forEach((o) => {
        if (ids.has(o.id)) return;
        const dependsOnDeleted =
          ((o.type === "segment" || o.type === "line") &&
            (Boolean(o.aId && ids.has(o.aId)) ||
              Boolean(o.bId && ids.has(o.bId)) ||
              Boolean(
                o.construction &&
                  (("sourceId" in o.construction &&
                    Boolean(
                      o.construction.sourceId &&
                        ids.has(o.construction.sourceId),
                    )) ||
                    ("sourceAId" in o.construction &&
                      Boolean(
                        o.construction.sourceAId &&
                          ids.has(o.construction.sourceAId),
                      )) ||
                    ("sourceBId" in o.construction &&
                      Boolean(
                        o.construction.sourceBId &&
                          ids.has(o.construction.sourceBId),
                      )) ||
                    ("throughId" in o.construction &&
                      ids.has(o.construction.throughId)) ||
                    ("angleId" in o.construction &&
                      Boolean(
                        o.construction.angleId &&
                          ids.has(o.construction.angleId),
                      )) ||
                    (o.construction.kind === "angleBisector" &&
                      [
                        o.construction.aId,
                        o.construction.vertexId,
                        o.construction.cId,
                      ].some((id) => Boolean(id && ids.has(id))))),
              ))) ||
          (o.type === "point" &&
            Boolean(
              o.dependency &&
                (o.dependency.kind === "midpoint"
                  ? ids.has(o.dependency.aId) || ids.has(o.dependency.bId)
                  : o.dependency.kind === "function"
                    ? ids.has(o.dependency.functionId)
                    : o.dependency.kind === "intersection"
                    ? ids.has(o.dependency.firstId) || ids.has(o.dependency.secondId)
                    : ids.has(o.dependency.sourceId) ||
                      (o.dependency.kind === "onLine" &&
                        Boolean((o.dependency.aId && ids.has(o.dependency.aId)) || (o.dependency.bId && ids.has(o.dependency.bId))))),
            )) ||
          (o.type === "angle" &&
            [o.aId, o.vertexId, o.cId].some((id) => ids.has(id))) ||
          (o.type === "polygon" && o.pointIds.some((id) => ids.has(id))) ||
          (o.type === "circle" &&
            (Boolean(o.centerId && ids.has(o.centerId)) ||
              Boolean(o.throughId && ids.has(o.throughId)) ||
              Boolean(o.threePointIds?.some((id) => ids.has(id)))));
        if (dependsOnDeleted) {
          ids.add(o.id);
          changed = true;
        }
      });
    }
    pushObjects(
      objects
        .filter((o) => !ids.has(o.id))
        .map((o) => o.type === "sketch" && o.pointIds ? { ...o, pointIds: o.pointIds.filter((id) => !ids.has(id)) } : o)
        .filter((o) => !(o.type === "sketch" && o.pointIds && o.pointIds.length < 2)),
    );
    setSelectedId(null);
    setOpenPropertiesId(null);
  };
  const copyWithTransform = (transform: (p: Point) => Point, label: string) => {
    if (
      !selected ||
      selected.type === "function" ||
      selected.type === "angle" ||
      selected.type === "slider" ||
      selected.type === "text"
    ) {
      setFeedback("בחרו נקודה, קטע, ישר, מצולע או מעגל לטרנספורמציה");
      return;
    }
    let points: PointObject[] = [],
      copy: MathObject;
    const clonePoint = (p: PointObject) => {
      const q = transform(pointById(p.id) ?? p),
        n: PointObject = {
          ...p,
          id: uid(),
          name: nextPointName([...objects, ...points]),
          x: q.x,
          y: q.y,
          dependency: undefined,
        };
      points.push(n);
      return n;
    };
    const cloneCoordinates = (p: Point, color: string) =>
      clonePoint({
        id: "",
        type: "point",
        name: "",
        x: p.x,
        y: p.y,
        color,
        showName: true,
        showCoords: false,
        guides: false,
      });
    if (selected.type === "point") {
      copy = clonePoint(selected);
      points = [];
    } else if (selected.type === "segment" || selected.type === "line") {
      const ep = segmentPoints(selected),
        a = cloneCoordinates(ep.a, selected.color),
        b = cloneCoordinates(ep.b, selected.color);
      copy = {
        ...selected,
        id: uid(),
        name: `${a.name}${b.name}`,
        a,
        b,
        aId: a.id,
        bId: b.id,
        construction: undefined,
      };
    } else if (selected.type === "polygon") {
      const pts = polygonPoints(selected).map(clonePoint);
      copy = {
        ...selected,
        id: uid(),
        name: `${selected.name}׳`,
        pointIds: pts.map((p) => p.id),
      };
    } else if (selected.type === "circle") {
      const data = circleData(selected),
        center = cloneCoordinates(data.center, selected.color);
      copy = {
        ...selected,
        id: uid(),
        name: `${selected.name}׳`,
        center,
        centerId: center.id,
        throughId: undefined,
        through: undefined,
        threePointIds: undefined,
        radius: data.r,
      };
    } else return;
    pushObjects([...objects, ...points, copy]);
    setSelectedId(copy.id);
    setOpenPropertiesId(copy.id);
    setFeedback(`${label} נוצר בהצלחה`);
  };
  const drawSliderPanelForExport = (ctx: CanvasRenderingContext2D) => {
    if (!canvasSliders.length) return;
    const width = 270,
      rowHeight = 76,
      height = 46 + canvasSliders.length * rowHeight,
      x = sliderPanelPos.x,
      y = sliderPanelPos.y;
    ctx.save();
    ctx.shadowColor = "rgba(18, 49, 58, .2)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = "rgba(255,255,255,.97)";
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 13);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "#bfd7d9";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#edf7f6";
    ctx.beginPath();
    ctx.roundRect(x, y, width, 42, [13, 13, 0, 0]);
    ctx.fill();
    ctx.fillStyle = "#174f4b";
    ctx.font = "700 14px Arial, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText("מחוונים", x + width - 14, y + 21);
    canvasSliders.forEach((slider, index) => {
      const top = y + 46 + index * rowHeight,
        trackX = x + 18,
        trackWidth = width - 36,
        ratio =
          slider.max === slider.min
            ? 0
            : (slider.value - slider.min) / (slider.max - slider.min),
        knobX = trackX + Math.max(0, Math.min(1, ratio)) * trackWidth;
      ctx.fillStyle = "#243e47";
      ctx.font = "700 13px Arial, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(
        `${slider.name} = ${round(slider.value, 4)}`,
        x + width - 16,
        top + 14,
      );
      ctx.strokeStyle = "#c7d6d9";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(trackX, top + 38);
      ctx.lineTo(trackX + trackWidth, top + 38);
      ctx.stroke();
      ctx.strokeStyle = slider.color;
      ctx.beginPath();
      ctx.moveTo(trackX, top + 38);
      ctx.lineTo(knobX, top + 38);
      ctx.stroke();
      ctx.fillStyle = slider.color;
      ctx.beginPath();
      ctx.arc(knobX, top + 38, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#647980";
      ctx.font = "11px Arial, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(String(slider.min), trackX, top + 59);
      ctx.textAlign = "right";
      ctx.fillText(String(slider.max), trackX + trackWidth, top + 59);
    });
    ctx.restore();
  };
  const cropPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(box.width, e.clientX - box.left)),
      y: Math.max(0, Math.min(box.height, e.clientY - box.top)),
      w: box.width,
      h: box.height,
    };
  };
  const startCrop = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = cropPointer(e),
      handle = (e.target as HTMLElement).closest<HTMLElement>("[data-crop]")?.dataset.crop as CropDrag["mode"] | undefined;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    cropDragRef.current = { mode: handle ?? "new", sx: p.x, sy: p.y, start: crop?.rect ?? null };
    setCrop((current) => current && { ...current, dragging: true });
  };
  const moveCrop = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = cropDragRef.current;
    if (!drag) return;
    const p = cropPointer(e),
      start = drag.start;
    let rect: CropRect;
    if (drag.mode === "move" && start) {
      rect = {
        ...start,
        x: Math.max(0, Math.min(p.w - start.w, start.x + p.x - drag.sx)),
        y: Math.max(0, Math.min(p.h - start.h, start.y + p.y - drag.sy)),
      };
    } else {
      // A new rectangle or a dragged corner: keep the opposite corner fixed.
      const fixed =
        drag.mode === "new" || !start
          ? { x: drag.sx, y: drag.sy }
          : {
              x: drag.mode.includes("w") ? start.x + start.w : start.x,
              y: drag.mode.includes("n") ? start.y + start.h : start.y,
            };
      rect = {
        x: Math.min(fixed.x, p.x),
        y: Math.min(fixed.y, p.y),
        w: Math.abs(p.x - fixed.x),
        h: Math.abs(p.y - fixed.y),
      };
    }
    setCrop({ rect, dragging: true });
  };
  const endCrop = () => {
    cropDragRef.current = null;
    setCrop((current) => current && {
      rect: current.rect && current.rect.w >= 8 && current.rect.h >= 8 ? current.rect : null,
      dragging: false,
    });
  };
  const exportCrop = (action: "save" | "copy") => {
    const rect = crop?.rect,
      canvas = canvasRef.current;
    if (!rect || !canvas) return;
    const dpr = canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
    draw();
    const image = new Promise<Blob>((resolve, reject) =>
      requestAnimationFrame(() => {
        const ctx = canvas.getContext("2d");
        if (ctx) drawSliderPanelForExport(ctx);
        const out = document.createElement("canvas");
        out.width = Math.max(1, Math.round(rect.w * dpr));
        out.height = Math.max(1, Math.round(rect.h * dpr));
        out.getContext("2d")?.drawImage(canvas, rect.x * dpr, rect.y * dpr, rect.w * dpr, rect.h * dpr, 0, 0, out.width, out.height);
        draw();
        out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))), "image/png");
      }),
    );
    if (action === "save") {
      image.then((blob) => {
        const url = URL.createObjectURL(blob),
          link = document.createElement("a");
        link.download = "המרחב-המתמטי-אזור.png";
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      setCrop(null);
      setFeedback("האזור שנבחר נשמר כתמונה");
      return;
    }
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      setFeedback("הדפדפן אינו מאפשר העתקת תמונה — נסו את שמירת התמונה");
      return;
    }
    // The clipboard item receives the promise right away so the copy still counts as part of the click.
    navigator.clipboard
      .write([new ClipboardItem({ "image/png": image })])
      .then(() => {
        setCrop(null);
        setFeedback("האזור הועתק — אפשר להדביק אותו במסמך");
      })
      .catch(() => setFeedback("ההעתקה נכשלה — נסו את שמירת התמונה"));
  };
  useEffect(() => {
    if (!crop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCrop(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [crop]);
  const exportPng = () => {
    draw();
    requestAnimationFrame(() => {
      const ctx = canvasRef.current!.getContext("2d");
      if (ctx) drawSliderPanelForExport(ctx);
      const link = document.createElement("a");
      link.download = "המרחב-המתמטי.png";
      link.href = canvasRef.current!.toDataURL("image/png");
      link.click();
      draw();
    });
  };
  const undo = () => {
      const prev = history.at(-1);
      if (prev) {
        setFuture((f) => [objects, ...f]);
        setObjects(prev);
        setHistory((h) => h.slice(0, -1));
      }
    },
    redo = () => {
      const next = future[0];
      if (next) {
        setHistory((h) => [...h, objects]);
        setObjects(next);
        setFuture((f) => f.slice(1));
      }
    },
    quadrantViewport = (view: QuadrantView, scale: number): Viewport => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (view === "all" || !rect) return { centerX: 0, centerY: 0, scale };
      // Move the origin to the matching corner or edge so the chosen quadrants fill the canvas.
      const bounds = quadrantBounds(view),
        unitsX = xTickStep / (scale * gridStep),
        unitsY = yTickStep / (scale * gridStep),
        offsetX = Math.max(0, rect.width / 2 - QUADRANT_ORIGIN_MARGIN) * unitsX,
        offsetY = Math.max(0, rect.height / 2 - QUADRANT_ORIGIN_MARGIN) * unitsY;
      return {
        centerX: bounds.xMin === 0 ? offsetX : bounds.xMax === 0 ? -offsetX : 0,
        centerY: bounds.yMin === 0 ? offsetY : bounds.yMax === 0 ? -offsetY : 0,
        scale,
      };
    },
    chooseQuadrantView = (view: QuadrantView) => {
      setQuadrantView(view);
      setViewport(quadrantViewport(view, viewport.scale));
    },
    fit = () =>
      setViewport(quadrantViewport(quadrantView, scaleForGridStep(gridStep)));
  const resetWorkspace = () => {
    if (
      objects.length &&
      !window.confirm("למחוק את כל האובייקטים ולהתחיל מרחב חדש?")
    )
      return;
    setObjects([]);
    setHistory([]);
    setFuture([]);
    setSelectedId(null);
    setOpenPropertiesId(null);
    resetPending();
    setMode("coordinates");
    setSections(MODE_DEFAULT_SECTIONS.coordinates);
    setTool("select");
    setViewport({ centerX: 0, centerY: 0, scale: scaleForGridStep(1) });
    setGridStep(1);
    setGridStepInput("1");
    setXTickStep(1);
    setYTickStep(1);
    setXTickInput("1");
    setYTickInput("1");
    setAxisLabels({ x: {}, y: {} });
    setLabelAxis("x");
    setLabelRange(20);
    setQuadrantView("all");
    setClipToQuadrants(true);
  };
  const saveScene = () => {
    const title = sceneTitle.trim() || "שרטוט";
    const text = serializeScene(
      title,
      { mode, viewport, gridStep, xTickStep, yTickStep, axisLabels, snap, showGrid, showAxes, showNumbers, quadrantView, clipToQuadrants, xAxisName, yAxisName, axisFontScale },
      objects,
    );
    const link = document.createElement("a");
    link.download = sceneFileName(title);
    link.href = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setSaveDialogOpen(false);
    setFeedback(`השרטוט נשמר בשם ${link.download}`);
  };
  const openSceneFile = async (file: File) => {
    let scene: ReturnType<typeof parseScene>;
    try {
      scene = parseScene(await file.text());
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "לא ניתן לפתוח את הקובץ.");
      return;
    }
    if (objects.length && !window.confirm("לפתוח את השרטוט במקום השרטוט הנוכחי?")) return;
    const { settings } = scene;
    const loadedMode = settings.mode && settings.mode in MODES ? (settings.mode as Mode) : "advanced";
    setObjects(scene.objects);
    setHistory([]);
    setFuture([]);
    setSelectedId(null);
    setOpenPropertiesId(null);
    resetPending();
    setTool("select");
    setMode(loadedMode);
    setSections(MODE_DEFAULT_SECTIONS[loadedMode]);
    const step = settings.gridStep ?? 1;
    setGridStep(step);
    setGridStepInput(String(step));
    setViewport(settings.viewport ?? { centerX: 0, centerY: 0, scale: scaleForGridStep(step) });
    const xStep = settings.xTickStep ?? 1, yStep = settings.yTickStep ?? 1;
    setXTickStep(xStep);
    setYTickStep(yStep);
    setXTickInput(String(xStep));
    setYTickInput(String(yStep));
    setAxisLabels(settings.axisLabels ?? { x: {}, y: {} });
    setSnap(settings.snap ?? true);
    setShowGrid(settings.showGrid ?? true);
    setShowAxes(settings.showAxes ?? true);
    setShowNumbers(settings.showNumbers ?? true);
    setQuadrantView(QUADRANT_VIEWS.some((v) => v.value === settings.quadrantView) ? (settings.quadrantView as QuadrantView) : "all");
    setClipToQuadrants(settings.clipToQuadrants ?? true);
    setXAxisName(settings.xAxisName ?? "x");
    setYAxisName(settings.yAxisName ?? "y");
    setAxisFontScale(settings.axisFontScale ?? 1);
    const title = scene.title || file.name.replace(/\.[^.]+$/, "");
    setSceneTitle(title);
    setFeedback(`השרטוט "${title}" נפתח`);
  };
  const applyGridStep = (raw: string) => {
    const v = Number(raw);
    if (Number.isFinite(v) && v > 0) {
      setGridStep(v);
      setGridStepInput(String(v));
      setViewport((x) => ({ ...x, scale: scaleForGridStep(v) }));
    } else setGridStepInput(String(gridStep));
  };
  const applyAxisStep = (raw: string, axis: "x" | "y") => {
    const value = Number(raw);
    const current = axis === "x" ? xTickStep : yTickStep;
    const setValue = axis === "x" ? setXTickStep : setYTickStep;
    const setInput = axis === "x" ? setXTickInput : setYTickInput;
    if (Number.isFinite(value) && value > 0) {
      setValue(value);
      setInput(String(value));
    } else setInput(String(current));
  };
  const shapeTools = MODE_SHAPE_TOOLS[mode],
    constructionTools = MODE_CONSTRUCTION_TOOLS[mode],
    modeAllowsFunctions = ["linear", "graphs", "advanced"].includes(mode),
    modeAllowsSliders = ["linear", "graphs", "advanced"].includes(mode),
    modeAllowsTransform = [
      "measurement",
      "linear",
      "graphs",
      "advanced",
    ].includes(mode);
  const hint = magneticTarget
    ? `מגנט: הצמדה אל ${magneticTarget}`
    : intersectionCandidates.length
      ? `נמצאו ${intersectionCandidates.length} נקודות חיתוך — לחצו על המסומנת הרצויה`
    : tool === "pointGraph"
      ? graphPending.length
        ? `סומנו ${graphPending.length} נקודות`
        : "סמנו נקודות שדרכן יעבור הגרף"
    : tool === "polygon"
      ? polygonPending.length
        ? `נבחרו ${polygonPending.length} קודקודים`
        : `בחרו קודקודים לפי הסדר`
      : tool === "angle"
        ? "בחרו שלוש נקודות; השנייה היא קודקוד הזווית"
        : tool === "angleBisector"
          ? anglePending.length
            ? `נבחרו ${anglePending.length} מתוך 3 נקודות; השנייה היא הקודקוד`
            : "בחרו זווית, שלוש נקודות, או שוק ואז קודקוד"
        : objectPending || linearPending
          ? "השלימו את הבחירה השנייה"
            : pending
              ? "בחרו נקודה שנייה"
            : tool === "text"
              ? "לחצו במקום שבו תרצו למקם את הטקסט"
            : tool === "select"
              ? "בחרו אובייקט או גררו נקודה וטקסט"
              : "פעלו במישור לפי הכלי שנבחר";

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="./logo-prisming.png" alt="Prismind" />
        </div>
        <div className="workspace-title">
          <span>{MODES[mode].label}</span>
        </div>
        <div className="top-actions">
          <button onClick={() => setHelpOpen(true)}>⌕ עזרה וחיפוש כלים</button>
          <button className="new-workspace" onClick={resetWorkspace}>
            ＋ חדש
          </button>
          <button
            className="history-action"
            onClick={undo}
            disabled={!history.length}
            title="ביטול פעולה"
            aria-label="ביטול פעולה"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 7H5v-4" />
              <path d="M5 7c2.1-2.2 4.6-3.3 7.5-3.1 4.3.3 7.6 3.9 7.5 8.2-.1 4.4-3.7 7.9-8.1 7.9-3.2 0-6-1.9-7.3-4.6" />
            </svg>
          </button>
          <button
            className="history-action"
            onClick={redo}
            disabled={!future.length}
            title="ביצוע מחדש"
            aria-label="ביצוע מחדש"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 7h4v-4" />
              <path d="M19 7c-2.1-2.2-4.6-3.3-7.5-3.1C7.2 4.2 3.9 7.8 4 12.1c.1 4.4 3.7 7.9 8.1 7.9 3.2 0 6-1.9 7.3-4.6" />
            </svg>
          </button>
          <button className="view-reset" onClick={fit}>איפוס תצוגה</button>
          <button
            className="export-action file-action"
            aria-haspopup="menu"
            aria-expanded={!!fileMenu}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setFileMenu((open) => (open ? null : { left: Math.max(8, Math.min(rect.left, window.innerWidth - 268)), top: rect.bottom + 6 }));
            }}
          >
            📁 קובץ ▾
          </button>
        </div>
        <button
          className="mobile-panel"
          onClick={() => setRightOpen((v) => !v)}
        >
          ☰ כלים
        </button>
      </header>
      {fileMenu && (
        <div className="file-menu-backdrop" onMouseDown={() => setFileMenu(null)}>
          <div className="file-menu" role="menu" style={{ left: fileMenu.left, top: fileMenu.top }} onMouseDown={(event) => event.stopPropagation()}>
            <button role="menuitem" className="save-action" onClick={() => { setFileMenu(null); setSaveDialogOpen(true); }}>
              <span>💾 שמירת שרטוט</span><small>קובץ שאפשר לפתוח שוב ולהמשיך לעבוד</small>
            </button>
            <button role="menuitem" className="open-action" onClick={() => { setFileMenu(null); sceneInputRef.current?.click(); }}>
              <span>📂 פתיחת שרטוט</span><small>או גררו קובץ שרטוט אל המישור</small>
            </button>
            <button role="menuitem" className="png-action" onClick={() => { setFileMenu(null); exportPng(); }}>
              <span>⇩ ייצוא PNG</span><small>תמונה של המישור</small>
            </button>
          </div>
        </div>
      )}
      <input
        ref={sceneInputRef}
        type="file"
        accept={`${SCENE_EXTENSION},application/json,.json`}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void openSceneFile(file);
        }}
      />
      {saveDialogOpen && (
        <div className="help-backdrop" onMouseDown={() => setSaveDialogOpen(false)}>
          <form
            className="help-dialog save-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="שמירת שרטוט"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              saveScene();
            }}
          >
            <div className="help-heading"><h2>שמירת שרטוט</h2><button type="button" aria-label="סגירה" onClick={() => setSaveDialogOpen(false)}>×</button></div>
            <p>השרטוט יישמר כקובץ מסוג merhav שאפשר לפתוח שוב בכפתור &quot;פתיחה&quot; או בגרירה אל המישור, והוא ימשיך לזוז ולהתעדכן.</p>
            <label htmlFor="scene-title">שם הקובץ</label>
            <input id="scene-title" autoFocus value={sceneTitle} onChange={(event) => setSceneTitle(event.target.value)} onFocus={(event) => event.target.select()} />
            <small>יישמר בשם: <bdi>{sceneFileName(sceneTitle)}</bdi></small>
            <div className="save-dialog-actions">
              <button type="button" onClick={() => setSaveDialogOpen(false)}>ביטול</button>
              <button type="submit" className="primary">שמירה</button>
            </div>
          </form>
        </div>
      )}
      {helpOpen && (
        <div className="help-backdrop" onMouseDown={() => setHelpOpen(false)}>
          <section className="help-dialog" role="dialog" aria-modal="true" aria-label="עזרה וחיפוש כלים" onMouseDown={(event) => event.stopPropagation()}>
            <div className="help-heading"><h2>עזרה וחיפוש כלים</h2><button aria-label="סגירה" onClick={() => setHelpOpen(false)}>×</button></div>
            <input autoFocus aria-label="חיפוש כלי או פעולה" placeholder="חפשו כלי או פעולה, למשל גובה" value={helpQuery} onChange={(event) => setHelpQuery(event.target.value)} />
            <div className="help-results">
              {matchingHelp.map((entry) => (
                <article className="help-result" key={entry.title}>
                  <div><strong>{entry.title}</strong><small>{entry.keepMode ? "כל סביבות העבודה" : MODES[entry.mode].label} ← {{ constructions: "בניות עזר", text: "טקסט והערות", shapes: "קטעים וצורות", view: "תצוגה והגדרות", functions: "גרפים ופונקציות", sliders: "מחוונים דינמיים", transform: "טרנספורמציות", objects: "רשימת אובייקטים" }[entry.section]}</small></div>
                  <p><b>מה זה?</b> {entry.definition}</p>
                  <p><b>איך משתמשים?</b> {entry.instruction}</p>
                  <button onClick={() => openHelpTool(entry)}>מעבר ←</button>
                </article>
              ))}
              {matchingHelp.length === 0 && <p className="help-empty">לא נמצא כלי מתאים. נסו לחפש בשם פעולה אחר.</p>}
            </div>
          </section>
        </div>
      )}
      {toolHint && !helpOpen && (
        <div id="tool-hint" className="tool-hint" role="tooltip" dir="rtl" style={{ left: toolHint.left, top: toolHint.top }}>
          <strong>{toolHint.entry.title}</strong>
          <p>{toolHint.entry.definition}</p>
          <p><b>איך בונים?</b> {toolHint.entry.instruction}</p>
        </div>
      )}
      {feedback && (
        <div
          className={`feedback ${feedback.includes("בהצלחה") || feedback.includes("נוסף") || feedback.startsWith("השרטוט") ? "success" : ""}`}
        >
          <span>{feedback}</span>
          <button onClick={() => setFeedback(null)}>×</button>
        </div>
      )}
      <section className="workspace">
        <aside className={`side-panel tools-panel ${rightOpen ? "open" : ""}`}>
          <div className="mobile-panel-head">
            <button
              className="mobile-close"
              onClick={() => setRightOpen(false)}
            >
              ×
            </button>
          </div>
          <div className="workspace-controls">
            <label className="field-label" htmlFor="workspace-mode">
              סביבת עבודה
            </label>
            <select
              id="workspace-mode"
              value={mode}
              onChange={(e) => {
                const nextMode = e.target.value as Mode;
                setMode(nextMode);
                setSections(MODE_DEFAULT_SECTIONS[nextMode]);
                if (nextMode === "linear") {
                  setFunctionKind("linear");
                  setEquation(FUNCTION_COPY.linear.example);
                  setEquationLatex(FUNCTION_COPY.linear.example);
                }
                chooseTool("select");
              }}
            >
              {Object.entries(MODES).map(([key, m]) => (
                <option key={key} value={key}>
                  {m.label}
                </option>
              ))}
            </select>
            <p className="mode-description">
              {MODES[mode].description}
              <small>{MODES[mode].grade}</small>
            </p>
            <div className="persistent-select-tool">
              <button
                className={tool === "select" ? "active" : ""}
                onClick={() => chooseTool("select")}
              >
                <svg className="select-cursor" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 3 19 12 12 13 9 20Z" />
                </svg>
                {TOOL_META.select.label}
              </button>
            </div>
          </div>
          <div className="workspace-setup">
            <div className="workspace-setup-title">סביבת עבודה</div>
          <ToolSection
            title="תצוגה והגדרות"
            open={sections.view}
            onToggle={() => toggleSection("view")}
          >
            <div className="grid-step-control">
              <div className="step-row">
                <span>מרווח הצמדה</span>
                <input
                  type="number"
                  min="0.0001"
                  step="any"
                  value={gridStepInput}
                  onChange={(e) => setGridStepInput(e.target.value)}
                  onBlur={(e) => applyGridStep(e.target.value)}
                />
              </div>
            </div>
            <div className="axis-step-fields">
              <label>קפיצות בציר X<input type="number" min="0.0001" step="any" value={xTickInput} onChange={(e) => setXTickInput(e.target.value)} onBlur={(e) => applyAxisStep(e.target.value, "x")} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
              <label>קפיצות בציר Y<input type="number" min="0.0001" step="any" value={yTickInput} onChange={(e) => setYTickInput(e.target.value)} onBlur={(e) => applyAxisStep(e.target.value, "y")} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                checked={snap}
                onChange={(e) => setSnap(e.target.checked)}
              />
              <span />
              הצמדה לרשת
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                checked={showGrid}
                onChange={(e) => setShowGrid(e.target.checked)}
              />
              <span />
              הצגת רשת
            </label>
            <label className="toggle">
              <input type="checkbox" checked={showAxes} onChange={(e) => setShowAxes(e.target.checked)} />
              <span />
              הצגת צירים
            </label>
            <label className="quadrant-control">
              רבעים מוצגים
              <select value={quadrantView} onChange={(e) => chooseQuadrantView(e.target.value as QuadrantView)}>
                {QUADRANT_VIEWS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            {quadrantView !== "all" && (
              <label className="toggle">
                <input type="checkbox" checked={clipToQuadrants} onChange={(e) => setClipToQuadrants(e.target.checked)} />
                <span />
                חיתוך גרפים וצורות לתחום
              </label>
            )}
            <div className="axis-name-fields">
              <label>שם הציר האופקי<input value={xAxisName} onChange={(e) => setXAxisName(e.target.value)} /></label>
              <label>שם הציר האנכי<input value={yAxisName} onChange={(e) => setYAxisName(e.target.value)} /></label>
            </div>
            <label className="axis-label-range">גודל התוויות בצירים
              <select value={axisFontScale} onChange={(e) => setAxisFontScale(Number(e.target.value))}>
                <option value={1}>רגיל</option>
                <option value={1.5}>גדול</option>
                <option value={2}>גדול מאוד</option>
                <option value={2.5}>ענק</option>
              </select>
            </label>
            <details className="axis-label-editor">
              <summary>תוויות מותאמות לצירים</summary>
              <p>מלאו רק את הערכים שתרצו להחליף, למשל 1 ← 10:00 או 5 ← 18:00.</p>
              <div className="axis-label-tabs" role="group" aria-label="בחירת ציר לתוויות">
                <button type="button" className={labelAxis === "x" ? "active" : ""} onClick={() => setLabelAxis("x")}>ציר X</button>
                <button type="button" className={labelAxis === "y" ? "active" : ""} onClick={() => setLabelAxis("y")}>ציר Y</button>
              </div>
              <label className="axis-label-range">ערכים מ־0 עד
                <input type="number" min="1" max="100" value={labelRange} onChange={(e) => setLabelRange(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />
              </label>
              <div className="axis-label-rows">
                {Array.from({ length: labelRange + 1 }, (_, value) => (
                  <label key={`${labelAxis}-${value}`} className="axis-label-row">
                    <span dir="ltr">{labelAxis.toUpperCase()} = {value}</span>
                    <input aria-label={`תווית ${labelAxis.toUpperCase()} שווה ${value}`} placeholder="תווית חדשה" value={axisLabels[labelAxis][value] ?? ""} onChange={(e) => {
                      const text = e.target.value;
                      setAxisLabels((current) => ({ ...current, [labelAxis]: { ...current[labelAxis], [value]: text } }));
                    }} />
                  </label>
                ))}
              </div>
            </details>
            <label className="toggle">
              <input
                type="checkbox"
                checked={showNumbers}
                onChange={(e) => setShowNumbers(e.target.checked)}
              />
              <span />
              הצגת מספרים
            </label>
          </ToolSection>
          <ToolSection
            title="טקסט והערות"
            open={sections.text ?? false}
            onToggle={() => toggleSection("text")}
          >
            <div className="text-tool">
              <label>
                הטקסט שיופיע במישור
                <textarea
                  rows={3}
                  value={textDraft}
                  placeholder="כתבו כותרת, הסבר או תשובה..."
                  onChange={(e) => setTextDraft(e.target.value)}
                />
              </label>
              <div className="text-tool-options">
                <label>
                  גודל
                  <input
                    type="number"
                    min={12}
                    max={72}
                    value={textSize}
                    onChange={(e) =>
                      setTextSize(Math.max(12, Math.min(72, Number(e.target.value) || 12)))
                    }
                  />
                </label>
                <label className="text-bold-option">
                  <input
                    type="checkbox"
                    checked={textBold}
                    onChange={(e) => setTextBold(e.target.checked)}
                  />
                  <span>טקסט מודגש</span>
                </label>
              </div>
              <button
                className={tool === "text" ? "active" : ""}
                onClick={() => {
                  if (!textDraft.trim()) {
                    setFeedback("כתבו טקסט לפני שממקמים אותו במישור");
                    return;
                  }
                  chooseTool("text");
                }}
              >
                T&nbsp;&nbsp;בחירה ואז מיקום במישור
              </button>
              <small>לאחר הלחיצה, לחצו במקום הרצוי על מערכת הצירים.</small>
            </div>
          </ToolSection>
          </div>
          {shapeTools.length > 0 && (
            <>
              <ToolSection
                title={
                  mode === "coordinates"
                    ? "נקודות"
                    : mode === "linear" || mode === "graphs"
                      ? "כלים בסיסיים"
                      : mode === "advanced"
                        ? "כלי גאומטריה"
                        : "קטעים וצורות"
                }
                open={sections.shapes}
                onToggle={() => toggleSection("shapes")}
              >
                <div className="tool-grid">
                  {shapeTools.map((t) => (
                    <button
                      key={t}
                      className={tool === t ? "active" : ""}
                      onClick={() => chooseTool(t)}
                      onMouseEnter={(event) => showToolHint(t, event.currentTarget)}
                      onMouseLeave={() => setToolHint(null)}
                      onFocus={(event) => showToolHint(t, event.currentTarget)}
                      onBlur={() => setToolHint(null)}
                      aria-describedby={toolHint?.entry.tool === t ? "tool-hint" : undefined}
                    >
                      {SHAPE_ICON_FILES[t] ? (
                        <img className="tool-icon" src={`/math-grids/tool-icons/${SHAPE_ICON_FILES[t]}`} alt="" aria-hidden="true" />
                      ) : (
                        <ToolIcon tool={t} />
                      )}
                      <span className="tool-label">{TOOL_META[t].label}</span>
                    </button>
                  ))}
                </div>
                {tool === "polygon" && polygonPending.length >= 3 && (
                  <button className="finish-shape" onClick={finishPolygon}>
                    סיום וסגירת המצולע
                  </button>
                )}
              </ToolSection>
              {constructionTools.length > 0 && (
                <ToolSection
                  title="בניות עזר"
                  open={sections.constructions}
                  onToggle={() => toggleSection("constructions")}
                >
                  <div className="tool-grid">
                    {constructionTools.map((t) => (
                      <button
                        key={t}
                        className={tool === t ? "active" : ""}
                        onClick={() => chooseTool(t)}
                        onMouseEnter={(event) => showToolHint(t, event.currentTarget)}
                        onMouseLeave={() => setToolHint(null)}
                        onFocus={(event) => showToolHint(t, event.currentTarget)}
                        onBlur={() => setToolHint(null)}
                        aria-describedby={toolHint?.entry.tool === t ? "tool-hint" : undefined}
                      >
                        <ToolIcon tool={t} />
                        <span className="tool-label">{TOOL_META[t].label}</span>
                      </button>
                    ))}
                  </div>
                </ToolSection>
              )}
            </>
          )}
          {modeAllowsFunctions && (
            <>
              <ToolSection
                title="גרפים ופונקציות"
                open={sections.functions}
                onToggle={() => toggleSection("functions")}
              >
                <button className={`sketch-tool-button ${tool === "sketch" ? "active" : ""}`} onClick={() => chooseTool("sketch")}
                  onMouseEnter={(event) => showToolHint("sketch", event.currentTarget)} onMouseLeave={() => setToolHint(null)}
                  onFocus={(event) => showToolHint("sketch", event.currentTarget)} onBlur={() => setToolHint(null)}>
                  <span aria-hidden="true">〰</span> שרטוט גרף חופשי
                </button>
                <button className={`sketch-tool-button ${tool === "pointGraph" ? "active" : ""}`} onClick={() => chooseTool("pointGraph")}
                  onMouseEnter={(event) => showToolHint("pointGraph", event.currentTarget)} onMouseLeave={() => setToolHint(null)}
                  onFocus={(event) => showToolHint("pointGraph", event.currentTarget)} onBlur={() => setToolHint(null)}>
                  <span aria-hidden="true">⤳</span> גרף דרך נקודות
                </button>
                {tool === "pointGraph" && (
                  <>
                    <div className="axis-label-tabs" role="group" aria-label="סוג הגרף">
                      <button type="button" className={graphInterpolation === "smooth" ? "active" : ""} onClick={() => setGraphInterpolation("smooth")}>עקומה חלקה</button>
                      <button type="button" className={graphInterpolation === "straight" ? "active" : ""} onClick={() => setGraphInterpolation("straight")}>קווים ישרים</button>
                    </div>
                    {graphPending.length >= 2 && (
                      <button className="finish-shape" onClick={finishPointGraph}>
                        סיום הגרף
                      </button>
                    )}
                  </>
                )}
                <p className="section-help panel-intro">בחרו פונקציה כדי להציג את הגרף שלה במישור.</p>
                {mode === "linear" ? (
                  <p className="fixed-function-kind">פונקציה קווית · y=mx+b</p>
                ) : null}
                <div className="form-section-label">משוואת הפונקציה</div>
                <button
                  className="open-keyboard"
                  onClick={() => {
                    setEditingFunctionId(null);
                    setKeyboardOpen(true);
                  }}
                >
                  <span
                    className="equation-preview"
                    title={equation}
                    aria-label={equation}
                  >
                    <MathDisplay latex={equationLatex} />
                  </span>
                  <b>הוספת פונקציה</b>
                </button>
                <p className="equation-help">
                  {mode === "linear"
                    ? FUNCTION_COPY.linear.hint
                    : "כתבו את הפונקציה הרצויה — סוג הגרף יזוהה אוטומטית"}
                </p>
              </ToolSection>
              {modeAllowsSliders && (
                <ToolSection
                  title="מחוונים דינמיים"
                  open={sections.sliders}
                  onToggle={() => toggleSection("sliders")}
              >
                <p className="section-help panel-intro">צרו משתנה שאפשר לשנות בעזרת מחוון.</p>
                <div className="slider-create">
                  <div>
                    <label>
                      משתנה
                      <input
                        value={sliderName}
                        maxLength={1}
                        onChange={(e) => setSliderName(e.target.value)}
                      />
                    </label>
                    <label>
                      ערך
                      <input
                        type="number"
                        value={sliderValue}
                        onChange={(e) => setSliderValue(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div>
                    <label>
                      מינ׳
                      <input
                        type="number"
                        value={sliderMin}
                        onChange={(e) => setSliderMin(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      מקס׳
                      <input
                        type="number"
                        value={sliderMax}
                        onChange={(e) => setSliderMax(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      צעד
                      <input
                        type="number"
                        min="0.0001"
                        value={sliderStep}
                        onChange={(e) => setSliderStep(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <button onClick={addSlider}>הוספת מחוון</button>
                </div>
                {sliders.length > 0 && <div className="form-section-label slider-list-title">מחוונים קיימים</div>}
                {sliders.map((s) => (
                  <div className="live-slider" key={s.id}>
                    <div>
                      <b>
                        {s.name} = {round(s.value, 4)}
                      </b>
                      <button
                        onClick={() => {
                          setSelectedId(s.id);
                          setOpenPropertiesId(s.id);
                        }}
                      >
                        ⋯
                      </button>
                    </div>
                    <label className="canvas-slider-toggle">
                      <input
                        type="checkbox"
                        checked={Boolean(s.showOnCanvas)}
                        onChange={(e) =>
                          setObjects((current) =>
                            current.map((object) =>
                              object.id === s.id && object.type === "slider"
                                ? { ...object, showOnCanvas: e.target.checked }
                                : object,
                            ),
                          )
                        }
                      />
                      <span>הצגה על מערכת הצירים</span>
                    </label>
                    <input
                      type="range"
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      value={s.value}
                      onChange={(e) =>
                        setObjects((os) =>
                          os.map((o) =>
                            o.id === s.id
                              ? { ...s, value: Number(e.target.value) }
                              : o,
                          ),
                        )
                      }
                    />
                    <small>
                      {s.min}
                      <span>{s.max}</span>
                    </small>
                  </div>
                ))}
                </ToolSection>
              )}
            </>
          )}
          {modeAllowsTransform && (
            <ToolSection
              title="טרנספורמציות"
              open={sections.transform}
              onToggle={() => toggleSection("transform")}
            >
              <p className="section-help panel-intro">
                בחרו אובייקט, ואז צרו עותק שעבר טרנספורמציה.
              </p>
              <div className="transform-block">
                <div className="form-section-label">הזזה</div>
                <div className="transform-fields">
                  <label>
                    Δx
                    <input type="number" value={moveX} onChange={(e) => setMoveX(Number(e.target.value))} />
                  </label>
                  <label>
                    Δy
                    <input type="number" value={moveY} onChange={(e) => setMoveY(Number(e.target.value))} />
                  </label>
                </div>
                <button className="transform-action"
                  onClick={() =>
                    copyWithTransform(
                      (p) => ({ x: p.x + moveX, y: p.y + moveY }),
                      "עותק מוזז",
                    )
                  }
                >
                  הזזה
                </button>
              </div>
              <div className="transform-block separated-block">
                <div className="form-section-label">סיבוב</div>
                <label className="rotation-label">זווית</label>
                <div className="rotation-controls">
                  <input id="rotation-angle" aria-label="זווית סיבוב במעלות" type="number" value={rotation} onChange={(e) => setRotation(Number(e.target.value))} />
                  <button className="transform-action"
                  onClick={() => {
                    const a = (rotation * Math.PI) / 180;
                    copyWithTransform(
                      (p) => ({
                        x: p.x * Math.cos(a) - p.y * Math.sin(a),
                        y: p.x * Math.sin(a) + p.y * Math.cos(a),
                      }),
                      "עותק מסובב",
                    );
                  }}
                  >סיבוב סביב הראשית</button>
                </div>
              </div>
              <div className="transform-block separated-block">
                <div className="form-section-label">שיקוף</div>
                <div className="reflection-buttons">
                <button
                  onClick={() =>
                    copyWithTransform(
                      (p) => ({ x: p.x, y: -p.y }),
                      "שיקוף בציר x",
                    )
                  }
                >
                  <span>שיקוף בציר x</span><span className="reflection-mark axis-x" aria-hidden="true" />
                </button>
                <button
                  onClick={() =>
                    copyWithTransform(
                      (p) => ({ x: -p.x, y: p.y }),
                      "שיקוף בציר y",
                    )
                  }
                >
                  <span>שיקוף בציר y</span><span className="reflection-mark axis-y" aria-hidden="true" />
                </button>
                <button
                  onClick={() =>
                    copyWithTransform(
                      (p) => ({ x: p.y, y: p.x }),
                      "שיקוף ב־y=x",
                    )
                  }
                >
                  <span>שיקוף ב־y=x</span><span className="reflection-mark axis-diagonal" aria-hidden="true" />
                </button>
                </div>
              </div>
            </ToolSection>
          )}
        </aside>
        <div
          className={`canvas-area${sceneDragOver ? " scene-drop" : ""}`}
          ref={wrapRef}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            setSceneDragOver(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSceneDragOver(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setSceneDragOver(false);
            const file = event.dataTransfer.files[0];
            if (file) void openSceneFile(file);
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onWheel={(e) => {
              e.preventDefault();
              setViewport((v) => ({
                ...v,
                scale: clampScale(
                  v.scale * (e.deltaY < 0 ? 1.12 : 0.89),
                  gridStep,
                ),
              }));
            }}
          />
          {canvasSliders.length > 0 && (
            <section
              className="canvas-slider-panel"
              style={{ left: sliderPanelPos.x, top: sliderPanelPos.y }}
              aria-label="מחוונים על מערכת הצירים"
            >
              <header
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const panel = e.currentTarget.parentElement!.getBoundingClientRect();
                  setSliderPanelDrag({
                    offsetX: e.clientX - panel.left,
                    offsetY: e.clientY - panel.top,
                  });
                }}
                onPointerMove={(e) => {
                  if (!sliderPanelDrag || !wrapRef.current) return;
                  const wrap = wrapRef.current.getBoundingClientRect(),
                    panelWidth = 270,
                    panelHeight = Math.min(
                      wrap.height - 12,
                      46 + canvasSliders.length * 76,
                    );
                  setSliderPanelPos({
                    x: Math.max(
                      6,
                      Math.min(
                        wrap.width - panelWidth - 6,
                        e.clientX - wrap.left - sliderPanelDrag.offsetX,
                      ),
                    ),
                    y: Math.max(
                      6,
                      Math.min(
                        wrap.height - panelHeight - 6,
                        e.clientY - wrap.top - sliderPanelDrag.offsetY,
                      ),
                    ),
                  });
                }}
                onPointerUp={() => setSliderPanelDrag(null)}
                onPointerCancel={() => setSliderPanelDrag(null)}
              >
                <span>⋮⋮</span>
                <strong>מחוונים</strong>
                <small>גררו כדי להזיז</small>
              </header>
              <div className="canvas-slider-list">
                {canvasSliders.map((slider) => (
                  <label key={slider.id}>
                    <b>
                      <span>{slider.name}</span> = {round(slider.value, 4)}
                    </b>
                    <input
                      type="range"
                      min={slider.min}
                      max={slider.max}
                      step={slider.step}
                      value={slider.value}
                      onChange={(e) =>
                        setObjects((current) =>
                          current.map((object) =>
                            object.id === slider.id && object.type === "slider"
                              ? { ...object, value: Number(e.target.value) }
                              : object,
                          ),
                        )
                      }
                    />
                    <small>
                      <span>{slider.min}</span>
                      <span>{slider.max}</span>
                    </small>
                  </label>
                ))}
              </div>
            </section>
          )}
          {crop && (
            <div
              className={`crop-overlay${crop.rect ? " has-rect" : ""}`}
              onPointerDown={startCrop}
              onPointerMove={moveCrop}
              onPointerUp={endCrop}
              onPointerCancel={endCrop}
            >
              {!crop.rect && !crop.dragging && (
                <div className="crop-hint">גררו מלבן סביב האזור שתרצו לייצא · Esc לביטול</div>
              )}
              {crop.rect && (
                <div
                  className="crop-box"
                  data-crop="move"
                  style={{ left: crop.rect.x, top: crop.rect.y, width: crop.rect.w, height: crop.rect.h }}
                >
                  {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                    <span key={corner} className={`crop-handle ${corner}`} data-crop={corner} />
                  ))}
                </div>
              )}
              {crop.rect && !crop.dragging && (() => {
                const rect = crop.rect,
                  area = wrapRef.current?.getBoundingClientRect(),
                  width = area?.width ?? 0,
                  height = area?.height ?? 0,
                  top = rect.y + rect.h + 52 <= height ? rect.y + rect.h + 10 : rect.y >= 52 ? rect.y - 46 : rect.y + 10,
                  center = Math.max(150, Math.min(width - 150, rect.x + rect.w / 2));
                return (
                  <div
                    className="crop-actions"
                    style={{ top, left: center }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button className="crop-primary" onClick={() => exportCrop("save")}>⇩ שמירת תמונה</button>
                    <button onClick={() => exportCrop("copy")}>⧉ העתקה</button>
                    <button onClick={() => setCrop(null)}>ביטול</button>
                  </div>
                );
              })()}
            </div>
          )}
          <div className="canvas-hint">{hint}</div>
          <button
            className="crop-launch"
            title="בחירת אזור במישור ושמירתו כתמונה או העתקתו"
            onClick={() => setCrop({ rect: null, dragging: false })}
          >
            ✂ ייצוא אזור
          </button>
          <div className="zoom">
            <button
              onClick={() =>
                setViewport((v) => ({
                  ...v,
                  scale: clampScale(v.scale * 1.2, gridStep),
                }))
              }
            >
              +
            </button>
            <span>
              {Math.round((viewport.scale / scaleForGridStep(gridStep)) * 100)}%
            </span>
            <button
              onClick={() =>
                setViewport((v) => ({
                  ...v,
                  scale: clampScale(v.scale / 1.2, gridStep),
                }))
              }
            >
              −
            </button>
          </div>
          <button
            className="mobile-objects"
            onClick={() => setLeftOpen((v) => !v)}
          >
            אובייקטים {objects.length}
          </button>
        </div>
        <aside className={`side-panel objects-panel ${leftOpen ? "open" : ""}`}>
          <div className="panel-title">
            <div>
              <strong>אובייקטים</strong>
              <span>
                {objects.length
                  ? `${objects.length} פריטים במישור`
                  : "עדיין לא נוצרו פריטים"}
              </span>
            </div>
            <button className="mobile-close" onClick={() => setLeftOpen(false)}>
              ×
            </button>
          </div>
          <div className="object-list">
            {objects.map((o) => (
              <Fragment key={o.id}>
                <div
                  className={`object-card ${selectedId === o.id ? "selected" : ""} ${o.hidden ? "hidden-object" : ""}`}
                >
                  <button
                    className="object-visibility"
                    aria-label={o.hidden ? "הצגת האובייקט" : "הסתרת האובייקט"}
                    aria-pressed={!o.hidden}
                    title={o.hidden ? "הצגת האובייקט" : "הסתרת האובייקט"}
                    onClick={() =>
                      pushObjects(
                        objects.map((candidate) =>
                          candidate.id === o.id
                            ? ({ ...candidate, hidden: !candidate.hidden } as MathObject)
                            : candidate,
                        ),
                      )
                    }
                  >
                    <i
                      className={o.hidden ? "visibility-empty" : "filled"}
                      style={{ "--object-color": o.color } as React.CSSProperties}
                    />
                  </button>
                  <button
                    className="object-main"
                    onClick={() => {
                      setSelectedId(o.id);
                      setTool("select");
                    }}
                  >
                    <span
                      className={
                        o.type === "function"
                          ? "function-object-label"
                          : "object-description"
                      }
                      title={
                        o.type === "function"
                          ? o.expression
                          : objectSummary(o.type === "point" ? pointById(o.id) ?? o : o, objects)
                      }
                    >
                      {o.type === "function" ? (
                        <MathDisplay latex={o.latex} />
                      ) : o.type === "slider" ? (
                        objectSummary(o, objects)
                      ) : (
                        objectSummary(o.type === "point" ? pointById(o.id) ?? o : o, objects)
                      )}
                    </span>
                  </button>
                  <button
                    className="object-toggle"
                    onClick={() => {
                      setSelectedId(o.id);
                      setOpenPropertiesId((v) => (v === o.id ? null : o.id));
                    }}
                  >
                    {openPropertiesId === o.id ? "⌄" : "›"}
                  </button>
                </div>
                {selectedId === o.id &&
                  openPropertiesId === o.id &&
                  selected && (
                    <div className="properties">
                      <div className="properties-title">
                        <strong>מאפייני האובייקט</strong>
                      </div>
                      {hasDerivedName(selected) ? (
                        <div className="name-field name-field-readonly">
                          <span>שם האובייקט</span>
                          <strong>
                            <ObjectNameDisplay
                              object={selected}
                              allObjects={objects}
                            />
                          </strong>
                          <small>השם נקבע לפי נקודות הבנייה</small>
                        </div>
                      ) : (
                        <label className="name-field">
                          שם האובייקט
                          <input
                            defaultValue={selected.name}
                            key={`${selected.id}-${selected.name}`}
                            onBlur={(e) => renameSelected(e.target.value)}
                          />
                        </label>
                      )}
                      <label className="toggle">
                        <input
                          type="checkbox"
                          checked={!selected.hidden}
                          onChange={(e) =>
                            updateSelected({ hidden: !e.target.checked })
                          }
                        />
                        <span />
                        הצגת האובייקט במישור
                      </label>
                      {selected.type === "point" && (
                        <>
                          <div className="xy-row">
                            <label>
                              X
                              <input
                                type="number"
                                value={(pointById(selected.id) ?? selected).x}
                                disabled={Boolean(selected.dependency)}
                                onChange={(e) =>
                                  updateSelected({ x: Number(e.target.value) })
                                }
                              />
                            </label>
                            <label>
                              Y
                              <input
                                type="number"
                                value={(pointById(selected.id) ?? selected).y}
                                disabled={Boolean(selected.dependency)}
                                onChange={(e) =>
                                  updateSelected({ y: Number(e.target.value) })
                                }
                              />
                            </label>
                          </div>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showName}
                              onChange={(e) =>
                                updateSelected({ showName: e.target.checked })
                              }
                            />
                            <span />
                            הצגת שם
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showCoords}
                              onChange={(e) =>
                                updateSelected({ showCoords: e.target.checked })
                              }
                            />
                            <span />
                            הצגת שיעורים
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.guides}
                              onChange={(e) =>
                                updateSelected({ guides: e.target.checked })
                              }
                            />
                            <span />
                            קווי עזר לצירים
                          </label>
                          <div className="line-appearance">
                            <label>
                              צורת הנקודה
                              <select
                                value={selected.shape ?? "circle"}
                                onChange={(e) =>
                                  updateSelected({ shape: e.target.value as PointShape })
                                }
                              >
                                <option value="circle">עיגול</option>
                                <option value="diamond">יהלום</option>
                                <option value="square">ריבוע</option>
                              </select>
                            </label>
                            <label>
                              מילוי
                              <select
                                value={selected.hollow ? "hollow" : "filled"}
                                onChange={(e) =>
                                  updateSelected({ hollow: e.target.value === "hollow" })
                                }
                              >
                                <option value="filled">מלא</option>
                                <option value="hollow">ריק</option>
                              </select>
                            </label>
                          </div>
                        </>
                      )}
                      {selected.type === "sketch" && selected.pointIds && (
                        <div className="axis-label-tabs" role="group" aria-label="סוג הגרף">
                          <button type="button" className={(selected.interpolation ?? "smooth") === "smooth" ? "active" : ""} onClick={() => updateSelected({ interpolation: "smooth" })}>עקומה חלקה</button>
                          <button type="button" className={selected.interpolation === "straight" ? "active" : ""} onClick={() => updateSelected({ interpolation: "straight" })}>קווים ישרים</button>
                        </div>
                      )}
                      {(selected.type === "segment" ||
                        selected.type === "line") && (
                        <>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showSlope}
                              onChange={(e) =>
                                updateSelected({ showSlope: e.target.checked })
                              }
                            />
                            <span />
                            הצגת שיפוע
                            <bdi className="property-value" dir="ltr">{slope(segmentPoints(selected).a, segmentPoints(selected).b) === Infinity ? "לא מוגדר" : round(slope(segmentPoints(selected).a, segmentPoints(selected).b))}</bdi>
                          </label>
                          {selected.type === "segment" && (
                            <label className="toggle">
                              <input
                                type="checkbox"
                                checked={selected.showLength}
                                onChange={(e) =>
                                  updateSelected({
                                    showLength: e.target.checked,
                                  })
                                }
                              />
                              <span />
                              הצגת אורך
                              <bdi className="property-value" dir="ltr">{round(distance(segmentPoints(selected).a, segmentPoints(selected).b))}</bdi>
                            </label>
                          )}
                          {selected.type === "line" && <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showLabel}
                              onChange={(e) =>
                                updateSelected({ showLabel: e.target.checked })
                              }
                            />
                            <span />
                            הצגת משוואת הישר
                            <bdi className="property-value" dir="ltr">{lineEquation(segmentPoints(selected).a, segmentPoints(selected).b)}</bdi>
                          </label>}
                        </>
                      )}
                      {selected.type === "angle" && (
                        <label className="toggle">
                          <input
                            type="checkbox"
                            checked={selected.showMeasure}
                            onChange={(e) =>
                              updateSelected({ showMeasure: e.target.checked })
                            }
                          />
                          <span />
                          הצגת גודל
                          {pointById(selected.aId) && pointById(selected.vertexId) && pointById(selected.cId) && <bdi className="property-value" dir="ltr">{round(angleDegrees(pointById(selected.aId)!, pointById(selected.vertexId)!, pointById(selected.cId)!), 1)}°</bdi>}
                        </label>
                      )}
                      {selected.type === "polygon" && (
                        <>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.fill}
                              onChange={(e) =>
                                updateSelected({ fill: e.target.checked })
                              }
                            />
                            <span />
                            מילוי שקוף
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showLengths}
                              onChange={(e) =>
                                updateSelected({
                                  showLengths: e.target.checked,
                                })
                              }
                            />
                            <span />
                            אורכי צלעות
                          </label>
                          <div className="property-measures" dir="ltr">{polygonPoints(selected).map((point, index, points) => <bdi key={index} dir="ltr">{point.name}{points[(index + 1) % points.length].name}: {round(distance(point, points[(index + 1) % points.length]))}</bdi>)}</div>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showAngles}
                              onChange={(e) =>
                                updateSelected({ showAngles: e.target.checked })
                              }
                            />
                            <span />
                            גודל זוויות
                          </label>
                          <div className="property-measures" dir="ltr">{polygonPoints(selected).map((point, index, points) => <bdi key={index} dir="ltr">∡{point.name}: {round(polygonInteriorAngle(points, index), 1)}°</bdi>)}</div>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showPerimeter}
                              onChange={(e) =>
                                updateSelected({
                                  showPerimeter: e.target.checked,
                                })
                              }
                            />
                            <span />
                            היקף
                            <bdi className="property-value" dir="ltr">{round(polygonPerimeter(polygonPoints(selected)))}</bdi>
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showArea}
                              onChange={(e) =>
                                updateSelected({ showArea: e.target.checked })
                              }
                            />
                            <span />
                            שטח
                            <bdi className="property-value" dir="ltr">{round(polygonArea(polygonPoints(selected)))}</bdi>
                          </label>
                        </>
                      )}
                      {selected.type === "circle" && (
                        <>
                          <label className="radius-field">
                            רדיוס
                            <input
                              type="number"
                              min="0.0001"
                              disabled={Boolean(
                                selected.throughId || selected.threePointIds,
                              )}
                              value={round(circleData(selected).r, 5)}
                              onChange={(e) =>
                                updateSelected({
                                  radius: Math.max(
                                    0.0001,
                                    Number(e.target.value),
                                  ),
                                })
                              }
                            />
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.fill}
                              onChange={(e) =>
                                updateSelected({ fill: e.target.checked })
                              }
                            />
                            <span />
                            מילוי שקוף
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showCenter}
                              onChange={(e) =>
                                updateSelected({ showCenter: e.target.checked })
                              }
                            />
                            <span />
                            מרכז
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showRadius}
                              onChange={(e) =>
                                updateSelected({ showRadius: e.target.checked })
                              }
                            />
                            <span />
                            רדיוס
                            <bdi className="property-value" dir="ltr">{round(circleData(selected).r)}</bdi>
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showDiameter}
                              onChange={(e) =>
                                updateSelected({
                                  showDiameter: e.target.checked,
                                })
                              }
                            />
                            <span />
                            קוטר
                            <bdi className="property-value" dir="ltr">{round(2 * circleData(selected).r)}</bdi>
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showCircumference}
                              onChange={(e) =>
                                updateSelected({
                                  showCircumference: e.target.checked,
                                })
                              }
                            />
                            <span />
                            היקף
                            <bdi className="property-value" dir="ltr">{round(2 * Math.PI * circleData(selected).r)}</bdi>
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showArea}
                              onChange={(e) =>
                                updateSelected({ showArea: e.target.checked })
                              }
                            />
                            <span />
                            שטח
                            <bdi className="property-value" dir="ltr">{round(Math.PI * circleData(selected).r ** 2)}</bdi>
                          </label>
                        </>
                      )}
                      {selected.type === "function" && (
                        <>
                          <div className="property-equation">
                            <MathDisplay latex={selected.latex} />
                          </div>
                          <button
                            className="edit-function"
                            onClick={() => {
                              setEditingFunctionId(selected.id);
                              setEquation(selected.expression);
                              setEquationLatex(selected.latex);
                              setKeyboardOpen(true);
                            }}
                          >
                            ✎ עריכת הפונקציה
                          </button>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showEquation}
                              onChange={(e) =>
                                updateSelected({
                                  showEquation: e.target.checked,
                                })
                              }
                            />
                            <span />
                            הצגת תווית
                          </label>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={selected.showTable}
                              onChange={(e) =>
                                updateSelected({ showTable: e.target.checked })
                              }
                            />
                            <span />
                            הצגת טבלת ערכים
                          </label>
                          {selected.showTable && (
                            <table className="value-table">
                              <thead>
                                <tr>
                                  <th>x</th>
                                  <th>y</th>
                                </tr>
                              </thead>
                              <tbody>
                                {[-2, -1, 0, 1, 2].map((x) => {
                                  let y = NaN;
                                  try {
                                    if (inFunctionDomain(x, selected)) y = expressionEvaluator(
                                      selected.expression,
                                    ).evaluate(x);
                                  } catch {}
                                  return (
                                    <tr key={x}>
                                      <td>{x}</td>
                                      <td>
                                        {Number.isFinite(y)
                                          ? round(y, 3)
                                          : "לא מוגדר"}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                          <div className="domain-fields">
                            <strong>הגבלת תחום (אופציונלי)</strong>
                            <div>
                              <label>
                                מ־x
                                <input
                                  type="number"
                                  value={selected.domainMin ?? ""}
                                  onChange={(e) =>
                                    updateSelected({
                                      domainMin:
                                        e.target.value === ""
                                          ? undefined
                                          : Number(e.target.value),
                                    })
                                  }
                                />
                              </label>
                              <label>
                                עד x
                                <input
                                  type="number"
                                  value={selected.domainMax ?? ""}
                                  onChange={(e) =>
                                    updateSelected({
                                      domainMax:
                                        e.target.value === ""
                                          ? undefined
                                          : Number(e.target.value),
                                    })
                                  }
                                />
                              </label>
                            </div>
                            <label className="toggle">
                              <input
                                type="checkbox"
                                checked={selected.minClosed}
                                onChange={(e) =>
                                  updateSelected({
                                    minClosed: e.target.checked,
                                  })
                                }
                              />
                              <span />
                              קצה שמאלי סגור
                            </label>
                            <label className="toggle">
                              <input
                                type="checkbox"
                                checked={selected.maxClosed}
                                onChange={(e) =>
                                  updateSelected({
                                    maxClosed: e.target.checked,
                                  })
                                }
                              />
                              <span />
                              קצה ימני סגור
                            </label>
                          </div>
                        </>
                      )}
                      {selected.type === "slider" && (
                        <>
                          <label className="toggle">
                            <input
                              type="checkbox"
                              checked={Boolean(selected.showOnCanvas)}
                              onChange={(e) =>
                                updateSelected({ showOnCanvas: e.target.checked })
                              }
                            />
                            <span />
                            הצגה בתיבה על מערכת הצירים
                          </label>
                          <div className="slider-properties">
                            <label>
                              מינימום
                              <input
                                type="number"
                                value={selected.min}
                                onChange={(e) =>
                                  updateSelected({ min: Number(e.target.value) })
                                }
                              />
                            </label>
                            <label>
                              מקסימום
                              <input
                                type="number"
                                value={selected.max}
                                onChange={(e) =>
                                  updateSelected({ max: Number(e.target.value) })
                                }
                              />
                            </label>
                            <label>
                              צעד
                              <input
                                type="number"
                                value={selected.step}
                                onChange={(e) =>
                                  updateSelected({ step: Number(e.target.value) })
                                }
                              />
                            </label>
                          </div>
                        </>
                      )}
                      {selected.type === "text" && (
                        <div className="text-properties">
                          <label>
                            תוכן הטקסט
                            <textarea
                              rows={4}
                              value={selected.text}
                              onChange={(e) => updateSelected({ text: e.target.value })}
                            />
                          </label>
                          <div>
                            <label>
                              גודל
                              <input
                                type="number"
                                min={12}
                                max={72}
                                value={selected.fontSize}
                                onChange={(e) =>
                                  updateSelected({
                                    fontSize: Math.max(
                                      12,
                                      Math.min(72, Number(e.target.value) || 12),
                                    ),
                                  })
                                }
                              />
                            </label>
                            <label className="text-bold-property">
                              <input
                                type="checkbox"
                                checked={selected.bold}
                                onChange={(e) =>
                                  updateSelected({ bold: e.target.checked })
                                }
                              />
                              מודגש
                            </label>
                          </div>
                        </div>
                      )}
                      {selected.type !== "point" &&
                        selected.type !== "slider" &&
                        selected.type !== "text" && (
                          <div className="line-appearance">
                            <label>
                              עובי
                              <select
                                value={selected.strokeWidth}
                                onChange={(e) =>
                                  updateSelected({
                                    strokeWidth: Number(e.target.value),
                                  })
                                }
                              >
                                {[1, 1.5, 2, 2.5, 3, 4, 5, 6].map((v) => (
                                  <option key={v}>{v}</option>
                                ))}
                              </select>
                            </label>
                            <label>
                              סגנון
                              <select
                                value={selected.strokeStyle}
                                onChange={(e) =>
                                  updateSelected({
                                    strokeStyle: e.target.value as StrokeStyle,
                                  })
                                }
                              >
                                {STROKE_STYLES.map((v) => (
                                  <option key={v.value} value={v.value}>
                                    {v.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        )}
                      <div className="colors">
                        {COLORS.map((c) => (
                          <button
                            key={c}
                            aria-label={`צבע ${c}`}
                            style={{ background: c }}
                            className={selected.color === c ? "chosen" : ""}
                            onClick={() => updateSelected({ color: c })}
                          />
                        ))}
                      </div>
                      <button className="delete" onClick={removeSelected}>
                        מחיקת האובייקט
                      </button>
                    </div>
                  )}
              </Fragment>
            ))}
            {!objects.length && (
              <div className="empty">
                <span>＋</span>
                <p>
                  התחילו בהצבת נקודה,
                  <br />
                  בבניית צורה או בהוספת פונקציה
                </p>
              </div>
            )}
          </div>
        </aside>
      </section>
      <div
        className={`keyboard-backdrop ${radiusDialogOpen ? "open" : ""}`}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            setRadiusDialogOpen(false);
            setPending(null);
          }
        }}
      >
        <section className="radius-dialog" role="dialog" aria-modal="true">
          <header>
            <div>
              <strong>קביעת רדיוס המעגל</strong>
              <span>הזינו ערך חיובי עבור הרדיוס</span>
            </div>
            <button
              aria-label="סגירה"
              onClick={() => {
                setRadiusDialogOpen(false);
                setPending(null);
              }}
            >
              ×
            </button>
          </header>
          <label>
            רדיוס
            <input
              autoFocus
              type="number"
              min="0.0001"
              step="any"
              value={radiusInput}
              onChange={(e) => setRadiusInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") createCircleFromRadius();
              }}
            />
          </label>
          <div className="keyboard-actions">
            <button
              className="secondary"
              onClick={() => {
                setRadiusDialogOpen(false);
                setPending(null);
              }}
            >
              ביטול
            </button>
            <button className="primary" onClick={createCircleFromRadius}>
              יצירת המעגל
            </button>
          </div>
        </section>
      </div>
      <div
        className={`keyboard-backdrop ${keyboardOpen ? "open" : ""}`}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            setKeyboardOpen(false);
            setEditingFunctionId(null);
          }
        }}
      >
        <section className="keyboard-dialog" role="dialog" aria-modal="true">
          <header>
            <div>
              <strong>
                {editingFunctionId
                  ? "עריכת הפונקציה"
                  : mode === "linear"
                    ? "הוספת פונקציה קווית"
                    : "הוספת פונקציה"}
              </strong>
              <span>
                {editingFunctionId
                  ? "שנו את המשוואה ושמרו"
                  : mode === "linear"
                    ? FUNCTION_COPY.linear.hint
                    : "כתבו פונקציה והמערכת תזהה אוטומטית את סוג הגרף"}
              </span>
            </div>
            <button
              onClick={() => {
                setKeyboardOpen(false);
                setEditingFunctionId(null);
              }}
            >
              ×
            </button>
          </header>
          <div className="math-keyboard-host" ref={keyboardHostRef}>
            <div className="keyboard-loading">המקלדת המתמטית נטענת…</div>
          </div>
          <div className="keyboard-actions">
            <button
              className="secondary"
              onClick={() => setKeyboardOpen(false)}
            >
              ביטול
            </button>
            <button className="primary" onClick={saveEquation}>
              {editingFunctionId ? "שמירת השינויים" : "הוספה למישור"}
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
