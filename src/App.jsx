import React, { Suspense, lazy } from 'react';
import DemoApp from './DemoApp.jsx';

// The testing branch is compiled with VITE_DEMO_MODE=true. In that build,
// the Firebase-backed production module is not imported or executed.
const ProductionApp = import.meta.env.VITE_DEMO_MODE === 'true'
  ? null
  : lazy(() => import('./ProductionApp.jsx'));

export default function App() {
  if (import.meta.env.VITE_DEMO_MODE === 'true') return <DemoApp />;
  return <Suspense fallback={<div className="splash"><span>School Chat</span></div>}><ProductionApp /></Suspense>;
}
