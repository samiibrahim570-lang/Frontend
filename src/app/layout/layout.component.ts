import { Component, DestroyRef, OnInit, inject, computed, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/services/auth.service';
import { IconComponent } from '../shared/components/icon/icon.component';
import { MENU_GROUPS, MENU_ICON_MAP } from '../shared/config/menu-groups.config';
import { MenuPermission } from '../core/models/auth.model';
import { StockAlertService } from '../core/services/stock-alert.service';
import { NotificationBellComponent } from '../shared/components/notification-bell/notification-bell.component';
import { ThemeSwitcherComponent } from '../shared/components/theme-switcher/theme-switcher.component';
import { GlobalSearchComponent } from '../shared/components/global-search/global-search.component';
import { TenantService } from '../core/services/tenant.service';
import { BRAND } from '../core/config/brand.config';
import { DropdownComponent, OptionDirective } from '../shared/components/dropdown/dropdown.component';

interface DisplayGroup {
  label: string;
  icon: string;
  hint: string;
  menus: (MenuPermission & { icon: string })[];
}

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, IconComponent, NotificationBellComponent, ThemeSwitcherComponent, GlobalSearchComponent, DropdownComponent, OptionDirective],
  templateUrl: './layout.component.html',
  styleUrl: './layout.component.scss'
})
export class LayoutComponent implements OnInit {
  authService = inject(AuthService);
  stock = inject(StockAlertService);
  tenant = inject(TenantService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  readonly brand = BRAND;

  logoUrl = computed(() => this.tenant.logoUrl(this.tenant.currentCompany()?.logoPath));
  companyInitials = computed(() => {
    const name = this.tenant.currentCompany()?.name ?? BRAND.name;
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  });

  ngOnInit(): void {
    this.openGroupForUrl(this.router.url);
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((e) => {
      if (e instanceof NavigationEnd) this.openGroupForUrl(e.urlAfterRedirects);
    });
    // allowed companies/branches for the switcher; warm the letterhead cache used by exports
    this.tenant.loadContext().subscribe(() => this.tenant.letterhead().subscribe());
  }

  onCompanyChange(id: number): void {
    if (id && id !== this.tenant.companyId()) this.tenant.switchTo(id); // default branch of that company
  }

  onBranchChange(id: number): void {
    const companyId = this.tenant.companyId();
    if (id && companyId && id !== this.tenant.branchId()) this.tenant.switchTo(companyId, id);
  }

  canImport(): boolean {
    return ['CUSTOMER', 'SUPPLIER', 'ITEM'].some((k) => this.authService.canCreate(k));
  }

  sidebarOpen = true;
  mobileOpen = false;

  groupedMenus = computed<DisplayGroup[]>(() => {
    const visible = this.authService.visibleMenus;
    const groups: DisplayGroup[] = [];

    for (const group of MENU_GROUPS) {
      const menus = visible
        .filter((m) => group.keys.includes(m.menuKey.toUpperCase()))
        .sort((a, b) => group.keys.indexOf(a.menuKey.toUpperCase()) - group.keys.indexOf(b.menuKey.toUpperCase()))
        .map((m) => ({ ...m, icon: MENU_ICON_MAP[m.menuKey.toUpperCase()] || 'dashboard' }));

      if (menus.length > 0) {
        // the hint lists only the pages this user may open
        groups.push({ label: group.label, icon: group.icon, hint: menus.map((m) => m.menuName).join(', ').replace(/^Reports$/, 'View all reports'), menus });
      }
    }
    return groups;
  });

  // ---- Sidebar accordion: one section open at a time ----
  readonly aiGroup = 'AI Tools';
  private openGroup = signal<string | null>(null);
  readonly currentGroup = signal<string | null>(null);
  private lastPath = '';

  isOpen(label: string): boolean {
    return this.openGroup() === label;
  }

  toggleGroup(label: string): void {
    this.openGroup.set(this.isOpen(label) ? null : label);
  }

  hasItemMenu(group: DisplayGroup): boolean {
    return group.menus.some((m) => m.menuKey.toUpperCase() === 'ITEM');
  }

  /** Opens the section of the page being shown. Query-only changes keep whatever the user opened. */
  private openGroupForUrl(url: string): void {
    const path = url.split(/[?#]/)[0];
    if (path === this.lastPath) return;
    this.lastPath = path;
    const matches = (route?: string | null) => !!route && (path === route || path.startsWith(route + '/'));
    const label = ['/assistant', '/import'].some(matches)
      ? this.aiGroup
      : this.groupedMenus().find((g) => g.menus.some((m) => matches(m.route)))?.label;
    this.currentGroup.set(label ?? null);
    if (label) this.openGroup.set(label);
  }

  toggleSidebar(): void {
    this.sidebarOpen = !this.sidebarOpen;
  }

  toggleMobile(): void {
    this.mobileOpen = !this.mobileOpen;
  }

  closeMobile(): void {
    this.mobileOpen = false;
  }

  logout(): void {
    this.authService.logout();
    this.tenant.clear();
    this.router.navigate(['/login']);
  }
}
