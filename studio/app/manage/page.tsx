"use client";

import { Manager } from "@/components/Manager";
import { SignInGate } from "@/components/SignInGate";

export default function ManagePage() {
  return (
    <SignInGate title="Manage guides" screen="manage">
      {(access) => <Manager access={access} />}
    </SignInGate>
  );
}
