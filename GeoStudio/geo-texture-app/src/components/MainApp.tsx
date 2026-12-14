"use client";

import React, { useState } from "react";
import Sidebar from "./Sidebar";
import TopNav from "./TopNav";
import ProfileViewer from "./ProfileViewer";
import MapSelector from "./MapSelector";
import styles from "./MainApp.module.css";

export default function MainApp() {
  const [svgMode, setSvgMode] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [selectedEra, setSelectedEra] = useState<string | null>(null);
  const [selectedLithology, setSelectedLithology] = useState<string | null>(null);

  return (
    <div className={styles.appContainer}>
      <TopNav
        resourcesOpen={resourcesOpen}
        onToggleResources={() => setResourcesOpen(open => !open)}
      />
      
      <div className={styles.contentArea}>
        <Sidebar
          key={String(svgMode)}
          open={resourcesOpen}
          svgMode={svgMode}
          onToggleSvgMode={() => {
            setSvgMode(!svgMode);
            setResourcesOpen(!svgMode);
          }}
          selectedEra={selectedEra} 
          onSelectEra={setSelectedEra} 
          selectedLithology={selectedLithology}
          onSelectLithology={setSelectedLithology}
        />
        
        <main className={styles.mainViewer}>
          <div className={styles.mapPane} hidden={svgMode}>
            <MapSelector onSelectArea={() => setResourcesOpen(false)} />
          </div>
          {svgMode && (
            <ProfileViewer 
              selectedEra={selectedEra} 
              selectedLithology={selectedLithology} 
            />
          )}
        </main>
      </div>
    </div>
  );
}
