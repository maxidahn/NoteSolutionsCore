// Chequeo liviano de presencia de cookie + headers de seguridad. La validación real la hace requireOwner().
import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "hq_session"; // igual que src/lib/auth
const PUBLIC = ["/ingresar", "/api/"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isPublic = PUBLIC.some((p) => pathname.startsWith(p));
  let res: NextResponse;
  if (!isPublic && !request.cookies.get(SESSION_COOKIE)?.value) {
    const url = request.nextUrl.clone();
    url.pathname = "/ingresar";
    url.search = "";
    res = NextResponse.redirect(url);
  } else res = NextResponse.next();
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", pathname.startsWith("/ingresar/verificar") ? "no-referrer" : "strict-origin-when-cross-origin");
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico|txt)$).*)"],
};
