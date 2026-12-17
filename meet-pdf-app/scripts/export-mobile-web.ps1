$ErrorActionPreference = "Stop"

$AppRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent $AppRoot
$MobileBuildDir = Join-Path $AppRoot "dist\mobile-build"
$MobileAssetsDir = Join-Path $RepoRoot "MeetPdfMobile\app\src\main\assets\web"

Write-Host "1. Staging static mobile web build directory..."
if (Test-Path $MobileBuildDir) {
    # Remove junction safely before deleting folder
    $nmLink = Join-Path $MobileBuildDir "node_modules"
    if (Test-Path $nmLink) {
        cmd /c rmdir "$nmLink" 2>$null | Out-Null
    }
    Remove-Item $MobileBuildDir -Recurse -Force
}
New-Item -ItemType Directory -Path $MobileBuildDir -Force | Out-Null

Copy-Item (Join-Path $AppRoot "src") (Join-Path $MobileBuildDir "src") -Recurse -Force
Copy-Item (Join-Path $AppRoot "public") (Join-Path $MobileBuildDir "public") -Recurse -Force
Copy-Item (Join-Path $AppRoot "package.json") (Join-Path $MobileBuildDir "package.json") -Force
Copy-Item (Join-Path $AppRoot "tsconfig.json") (Join-Path $MobileBuildDir "tsconfig.json") -Force

# Remove server-only API routes and dynamic [roomId] route (static /room/page.tsx handles all /room/* URLs)
$ApiDir = Join-Path $MobileBuildDir "src\app\api"
if (Test-Path -LiteralPath $ApiDir) { Remove-Item -LiteralPath $ApiDir -Recurse -Force }
$DynRoomDir = Join-Path $MobileBuildDir "src\app\room\[roomId]"
if (Test-Path -LiteralPath $DynRoomDir) { Remove-Item -LiteralPath $DynRoomDir -Recurse -Force }

# Write static-export next.config.ts
@"
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
"@ | Set-Content (Join-Path $MobileBuildDir "next.config.ts") -Encoding UTF8

# Link node_modules from meet-pdf-app
$TargetNm = Join-Path $AppRoot "node_modules"
$LinkNm = Join-Path $MobileBuildDir "node_modules"
cmd /c mklink /J "$LinkNm" "$TargetNm" | Out-Null

Write-Host "2. Building static Next.js bundle for Android..."
Push-Location $MobileBuildDir
try {
    & npx.cmd next build
    if ($LASTEXITCODE -ne 0) {
        throw "Mobile static Next.js export failed"
    }
} finally {
    Pop-Location
}

Write-Host "3. Copying exported web bundle to MeetPdfMobile assets..."
if (Test-Path $MobileAssetsDir) { Remove-Item $MobileAssetsDir -Recurse -Force }
New-Item -ItemType Directory -Path $MobileAssetsDir -Force | Out-Null
Copy-Item (Join-Path $MobileBuildDir "out\*") $MobileAssetsDir -Recurse -Force

$nmLink = Join-Path $MobileBuildDir "node_modules"
if (Test-Path $nmLink) { cmd /c rmdir "$nmLink" 2>$null | Out-Null }

Write-Host "Done! Exported mobile web assets to $MobileAssetsDir"
