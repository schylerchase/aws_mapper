// These are the same self-contained collectors launched by the desktop app.
import shellScript from '../../scripts/export-aws-data.sh';
import powershellScript from '../../scripts/export-aws-data.ps1';

export const generateBashScript = () => shellScript;
export const generatePsScript = () => powershellScript;
