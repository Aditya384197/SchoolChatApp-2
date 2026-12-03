import React from 'react';
import OfflineApp from './OfflineApp.jsx';

// Testing branch: local-first app. The Firebase production implementation is
// preserved in ProductionApp.jsx but is not imported into this build.
export default function App() {
  return <OfflineApp />;
}
