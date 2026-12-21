import type {ReactNode} from "react";
import {intakeVerifyMetadata} from "../../lib/intake-verify-copy/server-metadata";
export async function generateMetadata(){return intakeVerifyMetadata({title:"Secure intake · PROOVRA"});}
export default function IntakeLayout({children}:{children:ReactNode}){return children;}
