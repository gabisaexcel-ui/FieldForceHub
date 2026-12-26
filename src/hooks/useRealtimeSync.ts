import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { DemoAccount } from "../types";

const REALTIME_TABLES = [
  "attendance_records",
  "leave_requests",
  "skp_documents",
  "program_tracker_tasks",
  "program_tracker_submissions",
  "expense_claims",
  "violations",
  "master_skus",
  "holidays",
  "city_ts_mappings",
  "sellout_records",
  "attendance_settings",
  "profiles",
] as const;

export function useRealtimeSync(account: DemoAccount, onChange: () => void) {
  const [connected, setConnected] = useState(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const accountKey = `${account.id}:${account.role}:${account.division}:${account.area}`;

  useEffect(() => {
    let debounceTimer: number | null = null;
    let lastFocusSyncAt = Date.now();
    const triggerSync = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        onChangeRef.current();
      }, 220);
    };

    const triggerFocusSync = () => {
      const now = Date.now();
      // Cegah storm refetch saat pindah aplikasi / tap bar browser di HP (cooldown 12 detik)
      if (now - lastFocusSyncAt < 12000) return;
      lastFocusSyncAt = now;
      triggerSync();
    };

    // 1. Sinkronisasi otomatis lintas tab di browser yang sama (storage event)
    const handleStorage = (e: StorageEvent) => {
      if (e.key && e.key.startsWith("fieldforce:")) {
        triggerSync();
      }
    };
    window.addEventListener("storage", handleStorage);

    // 2. Sinkronisasi otomatis saat kembali ke tab / fokus jendela (dengan cooldown agar tidak lag)
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        triggerFocusSync();
      }
    };
    const handleFocus = () => triggerFocusSync();
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleFocus);

    // 3. Supabase Realtime postgres_changes untuk semua tabel operasional
    const client = supabase;
    if (!client) {
      setConnected(true);
      return () => {
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        window.removeEventListener("storage", handleStorage);
        document.removeEventListener("visibilitychange", handleVisibility);
        window.removeEventListener("focus", handleFocus);
      };
    }

    let channel: ReturnType<typeof client.channel> | null = null;
    try {
      channel = client.channel(`fieldforce-live-sync-${account.id || "guest"}`);
      REALTIME_TABLES.forEach((tbl) => {
        channel = channel!.on(
          "postgres_changes",
          { event: "*", schema: "public", table: tbl },
          () => triggerSync()
        );
      });

      channel = channel.on("broadcast", { event: "data_changed" }, () => triggerSync());

      channel.subscribe((status) => {
        setConnected(status === "SUBSCRIBED");
      });
    } catch (err) {
      console.warn("Supabase Realtime sync fallback:", err);
      setConnected(false);
    }

    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      window.removeEventListener("storage", handleStorage);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleFocus);
      if (channel) {
        void client.removeChannel(channel);
      }
    };
  }, [accountKey, account.id]);

  return connected;
}
