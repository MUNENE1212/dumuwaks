import React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import AuthHelp from './AuthHelp';
import ToolsBackdrop from '@/components/art/ToolsBackdrop';

interface AuthShellProps {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  /** Hide the WhatsApp help line (it is on by default). */
  noHelp?: boolean;
}

/** The frame every auth screen shares: one centred card and a way to reach a person. */
const AuthShell: React.FC<AuthShellProps> = ({ title, description, children, noHelp }) => (
  <div className="relative flex items-start justify-center overflow-hidden bg-surface-100 px-3 py-6 sm:px-4 sm:py-14">
    <ToolsBackdrop />
    <div className="relative w-full max-w-md">
      <Card className="w-full">
        <CardHeader className="space-y-1 px-4 sm:px-6">
          <CardTitle className="text-center text-2xl font-bold sm:text-3xl">{title}</CardTitle>
          {description && <CardDescription className="text-center text-sm sm:text-base">{description}</CardDescription>}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
      {!noHelp && <AuthHelp />}
    </div>
  </div>
);

export default AuthShell;
