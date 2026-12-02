import {
  AfterContentChecked, ChangeDetectionStrategy, ChangeDetectorRef, Component, Directive, ElementRef, HostListener, Input,
  OnDestroy, booleanAttribute, computed, contentChildren, forwardRef, inject, input, output, signal, viewChild
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/** One choice inside <app-dropdown>. Its text is the label. */
@Directive({ selector: 'app-option', standalone: true })
export class OptionDirective {
  readonly value = input<any>(null);
  readonly disabled = input(false, { transform: booleanAttribute });
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  get label(): string { return (this.el.nativeElement.textContent ?? '').replace(/\s+/g, ' ').trim(); }
}

interface Choice { value: any; label: string; disabled: boolean; }

let nextId = 0;

/**
 * The app's only dropdown. Works with formControlName, ngModel, or [value] + (valueChange).
 * A search box appears by itself when the list is long.
 * The list opens in the browser's top layer, so tables and modals never cut it off.
 */
@Component({
  selector: 'app-dropdown',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './dropdown.component.html',
  styleUrl: './dropdown.component.scss',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => DropdownComponent), multi: true }]
})
export class DropdownComponent implements ControlValueAccessor, AfterContentChecked, OnDestroy {
  readonly placeholder = input('Select');
  readonly label = input('');
  readonly compact = input(false, { transform: booleanAttribute });
  readonly valueChange = output<any>();
  @Input() set value(v: any) { this.current.set(v); }

  readonly id = `dropdown-${nextId++}`;
  readonly current = signal<any>(null);
  readonly disabled = signal(false);
  readonly open = signal(false);
  readonly query = signal('');
  readonly active = signal(-1);
  readonly choices = signal<Choice[]>([]);

  readonly selected = computed(() => this.choices().find((c) => c.value === this.current()));
  readonly searchable = computed(() => this.choices().length > 7);
  readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? this.choices().filter((c) => c.label.toLowerCase().includes(q)) : this.choices();
  });

  private readonly options = contentChildren(OptionDirective, { descendants: true });
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private onChange: (v: any) => void = () => {};
  private onTouched: () => void = () => {};
  private typed = '';
  private typedAt = 0;

  // Option text comes from the parent's template, so re-read it after each parent update
  ngAfterContentChecked(): void {
    const next = this.options().map((o) => ({ value: o.value(), label: o.label, disabled: o.disabled() }));
    const old = this.choices();
    const same = next.length === old.length &&
      next.every((n, i) => n.value === old[i].value && n.label === old[i].label && n.disabled === old[i].disabled);
    if (!same) this.choices.set(next);
  }

  ngOnDestroy(): void { this.unlisten(); }

  writeValue(v: any): void { this.current.set(v); }
  registerOnChange(fn: (v: any) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(d: boolean): void {
    this.disabled.set(d);
    if (d) this.hide();
  }

  /** Screen-reader name: explicit label, else the form label, else the table column heading. */
  ariaName(): string | null {
    if (this.label()) return this.label();
    const el = this.host.nativeElement;
    const formLabel = el.closest('.form-group')?.querySelector('label');
    if (formLabel) return (formLabel.textContent ?? '').trim();
    const td = el.closest('td');
    return td?.closest('table')?.querySelectorAll('thead th')[td.cellIndex]?.textContent?.trim() || null;
  }

  toggle(): void {
    if (this.open()) this.hide();
    else this.show();
  }

  show(): void {
    if (this.disabled() || this.open()) return;
    this.query.set('');
    this.open.set(true);
    this.active.set(Math.max(0, this.choices().findIndex((c) => c.value === this.current())));
    this.cdr.detectChanges(); // the panel must exist before it can be shown and measured
    this.panel()?.nativeElement.showPopover?.();
    this.place();
    (this.searchBox() ?? this.trigger()).nativeElement.focus({ preventScroll: true });
    this.scrollToActive();
    document.addEventListener('pointerdown', this.onOutside, true);
    window.addEventListener('scroll', this.onScroll, true);
    window.addEventListener('resize', this.place);
  }

  hide(refocus = false): void {
    if (!this.open()) return;
    this.open.set(false);
    this.unlisten();
    this.onTouched();
    if (refocus) this.trigger().nativeElement.focus();
  }

  choose(c: Choice | undefined): void {
    if (!c || c.disabled) return;
    const changed = c.value !== this.current();
    this.hide(true);
    if (!changed) return;
    this.current.set(c.value);
    this.onChange(c.value);
    this.valueChange.emit(c.value);
  }

  search(text: string): void {
    this.query.set(text);
    this.active.set(this.filtered().findIndex((c) => !c.disabled));
    this.cdr.detectChanges();
    this.place();
  }

  onBlur(): void { if (!this.open()) this.onTouched(); }

  @HostListener('keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (!this.open()) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); this.show(); }
      return;
    }
    const inSearch = this.searchable();
    switch (e.key) {
      case 'ArrowDown': this.move(1); break;
      case 'ArrowUp': this.move(-1); break;
      case 'Home': if (inSearch) return; this.active.set(-1); this.move(1); break;
      case 'End': if (inSearch) return; this.active.set(0); this.move(-1); break;
      case 'Enter': this.choose(this.filtered()[this.active()]); break;
      case ' ': if (inSearch) return; this.choose(this.filtered()[this.active()]); break;
      case 'Escape': e.stopPropagation(); this.hide(true); break;
      case 'Tab': this.hide(true); return; // focus then moves on from the trigger
      default: if (!inSearch && e.key.length === 1) this.jumpTo(e.key); return;
    }
    e.preventDefault();
  }

  private move(step: number): void {
    const list = this.filtered();
    let i = this.active();
    for (let n = 0; n < list.length; n++) {
      i = (i + step + list.length) % list.length;
      if (!list[i].disabled) { this.active.set(i); break; }
    }
    this.scrollToActive();
  }

  private jumpTo(key: string): void {
    const now = Date.now();
    this.typed = now - this.typedAt > 700 ? key : this.typed + key;
    this.typedAt = now;
    const i = this.filtered().findIndex((c) => !c.disabled && c.label.toLowerCase().startsWith(this.typed.toLowerCase()));
    if (i >= 0) { this.active.set(i); this.scrollToActive(); }
  }

  private scrollToActive(): void {
    this.panel()?.nativeElement.querySelectorAll('.option')[this.active()]?.scrollIntoView({ block: 'nearest' });
  }

  private readonly place = (): void => {
    const panel = this.panel()?.nativeElement;
    if (!panel) return;
    const r = this.trigger().nativeElement.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) { this.hide(); return; }
    const gap = 6, edge = 8;
    const below = window.innerHeight - r.bottom - gap - edge;
    const above = r.top - gap - edge;
    panel.style.minWidth = `${Math.min(Math.max(r.width, 180), window.innerWidth - edge * 2)}px`;
    panel.style.maxHeight = '';
    const up = below < Math.min(panel.offsetHeight, 320) && above > below;
    panel.style.maxHeight = `${Math.min(320, up ? above : below)}px`;
    panel.style.top = `${up ? r.top - gap - panel.offsetHeight : r.bottom + gap}px`;
    panel.style.left = `${Math.max(edge, Math.min(r.left, window.innerWidth - panel.offsetWidth - edge))}px`;
  };

  private readonly onScroll = (e: Event): void => {
    if (!this.panel()?.nativeElement.contains(e.target as Node)) this.place();
  };

  private readonly onOutside = (e: Event): void => {
    if (!this.host.nativeElement.contains(e.target as Node)) this.hide();
  };

  private unlisten(): void {
    document.removeEventListener('pointerdown', this.onOutside, true);
    window.removeEventListener('scroll', this.onScroll, true);
    window.removeEventListener('resize', this.place);
  }
}
