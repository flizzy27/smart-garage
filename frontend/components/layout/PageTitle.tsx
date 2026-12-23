"use client";

import { useEffect } from "react";

const APP_NAME = "Smart Garage";

/** Names the browser tab after the page, so tabs and history can be told apart. */
export function PageTitle({ title }: { title: string }) {
  useEffect(() => {
    document.title = `${title} · ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [title]);
  return null;
}
