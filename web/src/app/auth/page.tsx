'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/store/auth';
import { Spinner } from '@/components/ui';
import { Logo } from '@/components/AppShell';

/** One-time browser login link issued by the bot (/login). */
function AuthInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const token = sp.get('token');
    if (!token) { setErr('В ссылке нет токена'); return; }
    useAuth.getState().loginWith('/api/auth/link', { token }).then(() => router.replace('/')).catch((e) => setErr(e.message));
  }, [sp, router]);
  return (
    <div className="grid min-h-dvh place-items-center p-6 text-center">
      <div><div className="flex justify-center"><Logo /></div>
        {err ? <><p className="mt-6 font-semibold">Не удалось войти</p><p className="mt-1 max-w-sm text-sm text-fog">{err}</p><a href="/" className="btn-primary mt-5">На главную</a></> : <><div className="mt-6 flex justify-center"><Spinner /></div><p className="mt-3 text-fog">Входим…</p></>}
      </div>
    </div>
  );
}
export default function AuthPage() { return <Suspense><AuthInner /></Suspense>; }
