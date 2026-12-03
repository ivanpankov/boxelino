import { formatArea, formatLength } from './units';
import { parseLength } from './parse';
import { DEFAULT_PRECISION, DEFAULT_UNIT, UNITS, type Unit, isUnit } from './units';

const STORAGE_KEY = 'boxelino.units';

/** Where the last-used settings are kept: the platform's preferences. */
interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * The display unit and number of decimals. They change how lengths are typed and
 * shown, never the geometry. The last-used values are remembered for new documents
 * and saved inside the file.
 */
export class UnitSettings {
  private current: Unit = DEFAULT_UNIT;
  private decimals: Record<Unit, number> = { ...DEFAULT_PRECISION };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly prefs: Prefs | null = null) {}

  /** Restores the last-used settings. Unavailable or corrupt storage falls back to the defaults. */
  static load(prefs: Prefs | null): UnitSettings {
    const settings = new UnitSettings(prefs);
    try {
      const saved = JSON.parse(prefs?.get(STORAGE_KEY) ?? 'null') as {
        unit?: unknown;
        precision?: Record<string, unknown>;
      } | null;
      if (saved && isUnit(saved.unit)) settings.current = saved.unit;
      for (const u of UNITS) {
        const p = saved?.precision?.[u];
        if (typeof p === 'number' && Number.isInteger(p) && p >= 0 && p <= 6) settings.decimals[u] = p;
      }
    } catch {
      /* keep the defaults */
    }
    settings.preferredUnit = settings.current;
    settings.preferredDecimals = { ...settings.decimals };
    return settings;
  }

  get unit(): Unit {
    return this.current;
  }

  /** Decimals shown for each unit. */
  get precisions(): Record<Unit, number> {
    return { ...this.decimals };
  }

  /** The unit and decimals last chosen by hand (or loaded): what a new document starts with. */
  get preferred(): { unit: Unit; precision: Record<Unit, number> } {
    return { unit: this.preferredUnit, precision: { ...this.preferredDecimals } };
  }

  /** Back to the preferred unit and decimals, for a new document. */
  applyPreferred(): void {
    this.apply(this.preferredUnit, this.preferredDecimals);
  }

  /**
   * Shows a document's own unit and decimals without making them the default for new
   * documents (that stays the last unit chosen by hand).
   */
  apply(unit: Unit, precision: Record<Unit, number>): void {
    this.current = unit;
    this.decimals = { ...precision };
    for (const l of this.listeners) l();
  }

  get precision(): number {
    return this.decimals[this.current];
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  setUnit(unit: Unit): void {
    if (unit === this.current) return;
    this.current = unit;
    this.changed();
  }

  setPrecision(unit: Unit, decimals: number): void {
    const d = Math.max(0, Math.min(6, Math.round(decimals)));
    if (d === this.decimals[unit]) return;
    this.decimals[unit] = d;
    this.changed();
  }

  /** Formats millimetres in the display unit. */
  format(mm: number): string {
    return formatLength(mm, this.current, this.precision);
  }

  /** Formats square millimetres in the display unit squared. */
  formatArea(mm2: number): string {
    return formatArea(mm2, this.current, this.precision);
  }

  /** Parses typed text to millimetres, using the display unit for bare numbers. */
  parse(text: string): number | null {
    return parseLength(text, this.current);
  }

  private preferredUnit: Unit = DEFAULT_UNIT;
  private preferredDecimals: Record<Unit, number> = { ...DEFAULT_PRECISION };

  private changed(): void {
    this.preferredUnit = this.current;
    this.preferredDecimals = { ...this.decimals };
    try {
      this.prefs?.set(STORAGE_KEY, JSON.stringify({ unit: this.current, precision: this.decimals }));
    } catch {
      /* private mode or full storage: the setting just is not remembered */
    }
    for (const l of this.listeners) l();
  }
}
