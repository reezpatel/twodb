#![doc = include_str!("../README.md")]
mod methods;
mod types;
pub use methods::*;
use twodb_contract::prelude::*;
pub use types::*;

contract!(
    "publish",
    methods = [
        OverviewCall,
        RunMaintenance,
        CreateSite,
        GetSite,
        RenameSite,
        MoveSite,
        SetSiteEnabled,
        DeleteSite,
        StartDeploy,
        PutManifestChunk,
        CloseManifest,
        ListDeploys,
        GetDeploy,
        FinishUpload,
        AbortDeploy,
        FinalizeDeploy,
        ListReleases,
        GetRelease,
        ReleaseFiles,
        DeleteRelease,
        RetryRelease,
        ListChannels,
        CreateChannel,
        UpdateChannel,
        PromoteChannel,
        DeleteChannel,
        GetConfig,
        ValidateConfig,
        SaveConfig,
        ApplyConfig,
        ListDomains,
        AddDomain,
        VerifyDomain,
        RetryDomain,
        SetDomainRouting,
        RemoveDomain,
        RetryCleanup,
        GetUsage,
        GetSettings,
        UpdateSettings,
        SuspendSite
    ],
    jobs = [PrepareRelease, CleanUp],
    events = [ReleaseReady, ReleasePromoted, DomainChanged]
);
