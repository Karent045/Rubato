'use client';
import { useApi } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { ErrorBox, PageLoader } from '@/components/ui';
import { ProfileView, type Profile } from '@/components/ProfileView';

export default function MyProfilePage() {
  const me = useAuth((s) => s.me);
  const { data, error, reload } = useApi<Profile>(me ? `/api/users/${me.id}` : null);
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <PageLoader />;
  return <ProfileView p={data} />;
}
