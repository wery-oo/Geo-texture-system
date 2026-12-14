"use client";

import React from "react";
import { Layers } from "lucide-react";
import styles from "./TopNav.module.css";

interface TopNavProps {
  resourcesOpen: boolean;
  onToggleResources: () => void;
}

export default function TopNav({ resourcesOpen, onToggleResources }: TopNavProps) {
  return (
    <header className={styles.topNav}>
      <div className={styles.logo}>
        <span className={styles.logoIcon} aria-hidden="true">◮</span>
        <h1>GeoStudio</h1>
      </div>
      <button
        className={styles.resources}
        type="button"
        aria-expanded={resourcesOpen}
        aria-controls="geology-resources"
        onClick={onToggleResources}
      >
        <Layers size={16} aria-hidden="true" />
        地质资源
      </button>

    </header>
  );
}
