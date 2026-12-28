"use client";

import { Manager } from "@/components/Manager";
import { PasscodeGate } from "@/components/PasscodeGate";

export default function ManagePage() {
  return (
    <PasscodeGate
      title="Manage guides"
      header="x-admin-passcode"
      storageKey="studio_admin_passcode"
      authPath="/api/admin/auth"
    >
      {(access) => <Manager access={access} />}
    </PasscodeGate>
  );
}
