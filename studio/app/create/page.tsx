"use client";

import { PasscodeGate } from "@/components/PasscodeGate";
import { Studio } from "@/components/Studio";

export default function CreatePage() {
  return (
    <PasscodeGate
      title="Sermon Guide Studio"
      header="x-app-passcode"
      storageKey="studio_passcode"
      authPath="/api/auth"
    >
      {(access) => <Studio access={access} />}
    </PasscodeGate>
  );
}
