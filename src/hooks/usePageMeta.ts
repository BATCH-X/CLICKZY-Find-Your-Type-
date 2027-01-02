import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const SITE_NAME = 'TWIBE';
const DEFAULT_TITLE = 'TWIBE — Connect Through Shared Interests & Real-Time Chat';
const DEFAULT_DESCRIPTION =
  'Join TWIBE to discover genuine people with shared interests, share posts, and chat in real time inside a calm, privacy-first social space.';

interface RouteMeta {
  title: string;
  description: string;
  indexable: boolean;
}

function getRouteMeta(pathname: string): RouteMeta {
  if (pathname === '/' || pathname === '/welcome') {
    return { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION, indexable: true };
  }
  if (pathname === '/login' || pathname === '/signin') {
    return {
      title: `Sign In — ${SITE_NAME}`,
      description: `Sign in to your ${SITE_NAME} account to connect with friends, explore shared interests, and chat in real time.`,
      indexable: true,
    };
  }
  if (pathname === '/signup') {
    return {
      title: `Create Account — ${SITE_NAME}`,
      description: `Join ${SITE_NAME} to meet genuine people who share your interests and start real-time conversations.`,
      indexable: true,
    };
  }
  if (pathname === '/logos') {
    return {
      title: `Brand Assets — ${SITE_NAME}`,
      description: `Download official ${SITE_NAME} vector SVG and PNG icon and wordmark assets.`,
      indexable: true,
    };
  }
  if (pathname === '/explore') {
    return { title: `Discover — ${SITE_NAME}`, description: DEFAULT_DESCRIPTION, indexable: false };
  }
  if (pathname === '/messages') {
    return { title: `Messages — ${SITE_NAME}`, description: DEFAULT_DESCRIPTION, indexable: false };
  }
  if (pathname === '/notifications') {
    return { title: `Notifications — ${SITE_NAME}`, description: DEFAULT_DESCRIPTION, indexable: false };
  }
  if (pathname === '/create') {
    return { title: `Create Post — ${SITE_NAME}`, description: DEFAULT_DESCRIPTION, indexable: false };
  }
  if (pathname === '/settings') {
    return { title: `Settings — ${SITE_NAME}`, description: DEFAULT_DESCRIPTION, indexable: false };
  }
  if (pathname.startsWith('/profile/')) {
    const handle = pathname.replace('/profile/', '').split('/')[0];
    return {
      title: handle ? `@${handle} — ${SITE_NAME}` : `Profile — ${SITE_NAME}`,
      description: DEFAULT_DESCRIPTION,
      indexable: false,
    };
  }
  if (pathname.startsWith('/post/')) {
    return { title: `Post — ${SITE_NAME}`, description: DEFAULT_DESCRIPTION, indexable: false };
  }
  return { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION, indexable: false };
}

function setMetaTag(attr: 'name' | 'property', key: string, content: string): void {
  let tag = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attr, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
}

function setCanonicalLink(href: string): void {
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function RouteMetaSync() {
  const { pathname } = useLocation();

  useEffect(() => {
    const meta = getRouteMeta(pathname);
    // Avoid duplicate URLs between /signin and /login or /welcome and /
    const canonicalPath =
      pathname === '/signin' ? '/login' : pathname === '/welcome' ? '/' : pathname || '/';
    const canonicalUrl = `${window.location.origin}${canonicalPath}`;

    document.title = meta.title;
    setCanonicalLink(canonicalUrl);
    setMetaTag('name', 'description', meta.description);
    setMetaTag('name', 'robots', meta.indexable ? 'index, follow' : 'noindex, nofollow');
    setMetaTag('property', 'og:site_name', SITE_NAME);
    setMetaTag('property', 'og:title', meta.title);
    setMetaTag('property', 'og:description', meta.description);
    setMetaTag('property', 'og:url', canonicalUrl);
    setMetaTag('property', 'og:image', `${window.location.origin}/og-image.jpg`);
    setMetaTag('name', 'twitter:title', meta.title);
    setMetaTag('name', 'twitter:description', meta.description);
    setMetaTag('name', 'twitter:image', `${window.location.origin}/og-image.jpg`);
  }, [pathname]);

  return null;
}
