import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';

export function IntegrationsModuleHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div>
      <Link
        href="/dashboard/integracoes"
        className="inline-flex items-center gap-1.5 text-xs text-sand-dark transition-colors hover:text-sand-light"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Integrações
      </Link>
      <h1 className="mt-3 font-display text-2xl font-bold text-sand-light">{title}</h1>
      <p className="mt-1 max-w-2xl text-sm text-sand-dark">{description}</p>
      {children}
    </div>
  );
}
