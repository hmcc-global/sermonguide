"use client";

import { SignInGate } from "@/components/SignInGate";
import { Studio } from "@/components/Studio";

export default function CreatePage() {
  return (
    <SignInGate title="Sermon Guide Studio" screen="create">
      {(access) => <Studio access={access} />}
    </SignInGate>
  );
}
