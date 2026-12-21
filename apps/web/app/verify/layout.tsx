import type {ReactNode} from "react";
import {intakeVerifyMetadata} from "../../lib/intake-verify-copy/server-metadata";
export async function generateMetadata(){return intakeVerifyMetadata({title:"Public verification · PROOVRA",description:"Review recorded integrity, custody and verification materials."});}
export default function VerifyLayout({children}:{children:ReactNode}){return children;}
