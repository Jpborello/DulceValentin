import { NextResponse } from 'next/server';
import { micaEnabled } from '@/lib/micaPause.mjs';

export function middleware() {
  if (!micaEnabled) return new NextResponse('Not Found', { status: 404 });
}

export const config = {
  matcher: '/supervisor/:path*',
};
