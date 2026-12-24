import { useEffect, useState } from 'react';

export type AppRoute =
  | '/'
  | '/background-remove'
  | '/4k-photo-converter'
  | '/tareeqa';

export interface RouteMeta {
  path: AppRoute;
  label: string;
  title: string;
  description: string;
}

export const APP_ROUTES: Record<AppRoute, RouteMeta> = {
  '/': {
    path: '/',
    label: 'Home',
    title: 'BG Remove — AI Background Remove & 4K Photo Converter',
    description:
      'Tez Cloudflare AI Background Remover aur 4K Photo Converter. Bina watermark full-resolution download.',
  },
  '/background-remove': {
    path: '/background-remove',
    label: 'Background Remove',
    title: 'Background Remove — AI Transparent PNG | BG Remove',
    description:
      'Photo ka background seconds mein saaf karein. Transparent PNG, solid colour, gradient ya custom photo background lagayein.',
  },
  '/4k-photo-converter': {
    path: '/4k-photo-converter',
    label: '4K Photo Converter',
    title: '4K Photo Converter — HD, 2K & 4K Upscaler | BG Remove',
    description:
      'Photo ko HD, 2K ya 4K ultra-clear resolution mein convert karein. JPG, PNG aur WEBP support bina watermark.',
  },
  '/tareeqa': {
    path: '/tareeqa',
    label: 'Tareeqa',
    title: 'Kaise Kaam Karta Hai & Privacy | BG Remove',
    description:
      'BG Remove aur 4K Photo Converter kaise kaam karta hai, privacy policy aur speed tafseelat.',
  },
};

const ROUTE_CHANGE_EVENT = 'bg-app-route-change';

export function normalizeRoute(pathname: string): AppRoute {
  const cleaned = pathname.trim().replace(/\/+$/, '') || '/';
  if (cleaned === '/background-remove') return '/background-remove';
  if (cleaned === '/4k-photo-converter') return '/4k-photo-converter';
  if (cleaned === '/tareeqa' || cleaned === '/how-it-works') return '/tareeqa';
  return '/';
}

export function getCurrentRoute(): AppRoute {
  if (typeof window === 'undefined') return '/';
  return normalizeRoute(window.location.pathname);
}

export function navigate(to: AppRoute, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  const target = normalizeRoute(to);
  const current = normalizeRoute(window.location.pathname);
  if (current !== target) {
    if (options?.replace) {
      window.history.replaceState({}, '', target);
    } else {
      window.history.pushState({}, '', target);
    }
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
  window.dispatchEvent(new CustomEvent(ROUTE_CHANGE_EVENT, { detail: target }));
}

export function useAppRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() => getCurrentRoute());

  useEffect(() => {
    const sync = () => {
      setRoute(getCurrentRoute());
    };
    window.addEventListener('popstate', sync);
    window.addEventListener(ROUTE_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(ROUTE_CHANGE_EVENT, sync);
    };
  }, []);

  useEffect(() => {
    const meta = APP_ROUTES[route];
    document.title = meta.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) {
      descEl.setAttribute('content', meta.description);
    }
  }, [route]);

  return route;
}
