// Embed the same Markdown in both the portable CLI and the native executable.
import AuthVaults from "../../skills/auth-vaults/SKILL.md" with { type: "text" };
import CustomVault from "../../skills/custom-vault/SKILL.md" with { type: "text" };
import Files from "../../skills/files/SKILL.md" with { type: "text" };
import Hansonhub from "../../skills/hansonhub/SKILL.md" with { type: "text" };
import Recovery from "../../skills/recovery/SKILL.md" with { type: "text" };
import SetupDoctor from "../../skills/setup-doctor/SKILL.md" with { type: "text" };
import VaultsBitwarden from "../../skills/vaults/bitwarden/SKILL.md" with { type: "text" };
import VaultsCustom from "../../skills/vaults/custom/SKILL.md" with { type: "text" };
import VaultsInfisical from "../../skills/vaults/infisical/SKILL.md" with { type: "text" };

export const builtins = [AuthVaults, CustomVault, Files, Hansonhub, Recovery, SetupDoctor, VaultsBitwarden, VaultsCustom, VaultsInfisical];
