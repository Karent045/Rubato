'use client';
import { use } from 'react';
import { useApi } from '@/lib/api';
import { ErrorBox, PageLoader } from '@/components/ui';
import { ProfileView, type Profile } from '@/components/ProfileView';

export default function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useApi<Profile>(`/api/users/${id}`, { refreshMs: 30000 });
  if (error && !data) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <PageLoader />;
  return <ProfileView p={data} />;
}
