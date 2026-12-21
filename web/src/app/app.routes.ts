import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { authGuard, loginPageGuard, moduleGuard } from './core/auth/auth.guards';
import { AuthService } from './core/auth/auth.service';

/** Feature pages are lazy-loaded; each module is guarded by role (the API enforces the same rules). */
export const routes: Routes = [
  {
    path: 'login',
    canActivate: [loginPageGuard],
    title: 'Sign in · RetailView',
    loadComponent: () => import('./features/login/login.page').then((m) => m.LoginPage),
  },
  {
    path: '',
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    canActivate: [authGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: () => {
          // Redirects run before guards, so handle the signed-out case here too.
          const auth = inject(AuthService);
          return auth.isAuthenticated() ? auth.homePath() : '/login';
        },
      },
      {
        path: 'sales',
        canActivate: [moduleGuard('sales')],
        title: 'Sales overview · RetailView',
        loadComponent: () => import('./features/sales/sales-overview.page').then((m) => m.SalesOverviewPage),
      },
      {
        path: 'stores',
        canActivate: [moduleGuard('stores')],
        title: 'Store comparison · RetailView',
        loadComponent: () => import('./features/stores/store-comparison.page').then((m) => m.StoreComparisonPage),
      },
      {
        path: 'stock',
        canActivate: [moduleGuard('stock')],
        title: 'Stock alerts · RetailView',
        loadComponent: () => import('./features/stock/stock-alerts.page').then((m) => m.StockAlertsPage),
      },
      {
        path: 'customers',
        canActivate: [moduleGuard('customers')],
        title: 'Customer segments · RetailView',
        loadComponent: () => import('./features/customers/customer-segments.page').then((m) => m.CustomerSegmentsPage),
      },
      {
        path: 'suppliers',
        canActivate: [moduleGuard('suppliers')],
        title: 'Supplier performance · RetailView',
        loadComponent: () =>
          import('./features/suppliers/supplier-performance.page').then((m) => m.SupplierPerformancePage),
      },
      {
        path: 'suppliers/:supplierId',
        canActivate: [moduleGuard('suppliers')],
        title: 'Supplier · RetailView',
        loadComponent: () => import('./features/suppliers/supplier-detail.page').then((m) => m.SupplierDetailPage),
      },
      {
        path: 'admin',
        canActivate: [moduleGuard('admin')],
        title: 'Admin · RetailView',
        loadComponent: () => import('./features/admin/admin.page').then((m) => m.AdminPage),
      },
      {
        path: 'forbidden',
        title: 'No access · RetailView',
        loadComponent: () => import('./features/misc/message.page').then((m) => m.MessagePage),
        data: { kind: 'forbidden' },
      },
      {
        path: '**',
        title: 'Not found · RetailView',
        loadComponent: () => import('./features/misc/message.page').then((m) => m.MessagePage),
        data: { kind: 'not-found' },
      },
    ],
  },
];
