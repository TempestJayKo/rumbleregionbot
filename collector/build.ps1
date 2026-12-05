param([string]$GameRoot='C:/Program Files (x86)/Steam/steamapps/common/RUMBLE')
$ErrorActionPreference='Stop'
$dotnet=(Get-Command dotnet.exe).Source
$dotnetRoot=Split-Path $dotnet -Parent
$sdk=Get-ChildItem (Join-Path $dotnetRoot 'sdk') -Directory |
    Where-Object Name -Match '^\d+\.\d+\.\d+$' | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
$runtime=Get-ChildItem (Join-Path $dotnetRoot 'shared/Microsoft.NETCore.App') -Directory |
    Where-Object Name -Match '^6\.0\.\d+$' | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if(!$sdk -or !$runtime) { throw 'A .NET SDK and .NET 6 runtime are required to rebuild the collector.' }
$compiler=Join-Path $sdk.FullName 'Roslyn/bincore/csc.dll'
$interop=Join-Path $GameRoot 'MelonLoader/Il2CppAssemblies'
$loader=Join-Path $GameRoot 'MelonLoader/net6'
$references=@(Get-ChildItem $runtime.FullName -Filter '*.dll' -File | ForEach-Object {
    try { [void][Reflection.AssemblyName]::GetAssemblyName($_.FullName); $_.FullName }
    catch [System.BadImageFormatException] { }
})
$references+=@('MelonLoader.dll','Il2CppInterop.Runtime.dll') | ForEach-Object {Join-Path $loader $_}
$references+=@('UnityEngine.CoreModule.dll','Il2Cppmscorlib.dll','Il2CppSystem.dll','Il2CppRUMBLE.Runtime.dll','Il2CppBucketheadEntertainment.Plugins.dll',
    'Il2CppPhotonUnityNetworking.dll','Il2CppPhotonRealtime.dll','Il2CppPhoton3Unity3D.dll') | ForEach-Object {Join-Path $interop $_}
foreach($ref in $references) {if(!(Test-Path -LiteralPath $ref -PathType Leaf)) {throw "Missing reference $ref"}}
$out=Join-Path $PSScriptRoot 'RumbleRegionCounts.dll'
$source=Join-Path $PSScriptRoot 'RegionCounts.cs'
$rsp=[IO.Path]::GetTempFileName()
try {
    $options=@('/nostdlib+','/target:library','/langversion:latest','/optimize+','/deterministic+',('/out:"'+$out+'"'))
    $options+=@($references | ForEach-Object {'/r:"'+$_+'"'})
    $options+='"'+$source+'"'
    $options | Set-Content -LiteralPath $rsp -Encoding UTF8
    & $dotnet $compiler ('@'+$rsp)
    if($LASTEXITCODE -ne 0) {throw 'Collector build failed.'}
} finally {Remove-Item -LiteralPath $rsp}
