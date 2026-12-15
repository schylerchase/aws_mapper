# Use the same AWS CLI resolution as the inventory collector, without a visible console.
$ErrorActionPreference = 'Stop'
& aws @args
exit $LASTEXITCODE
