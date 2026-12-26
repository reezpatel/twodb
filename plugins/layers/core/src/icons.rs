//! The icons of AWS, Azure and Google Cloud, logos of products, and general ones. All are in the program, so a drawing needs no network.
use flate2::read::GzDecoder;
use std::{collections::HashMap, io::Read, sync::LazyLock};

#[derive(Debug, PartialEq)]
pub struct Icon {
    pub set: &'static str,
    pub name: &'static str,
    pub(crate) view: &'static str,
    /// Made by `icons/build.mjs`. It has no program and no address, and each id begins with `~`.
    pub(crate) body: &'static str,
}
impl Icon {
    pub fn id(&self) -> String {
        format!("{}/{}", self.set, self.name)
    }
    /// Lines in the color of the theme, not a picture with colors of its own.
    pub fn lines(&self) -> bool {
        self.set == "general"
    }
}

type Set = LazyLock<(Vec<Icon>, HashMap<String, usize>)>;
macro_rules! sets {
    ($($id:literal, $name:literal;)*) => {
        /// The id of each set and what is in it.
        pub const SETS: &[(&str, &str)] = &[$(($id, $name)),*];
        static ALL: [Set; SETS.len()] = [$(LazyLock::new(|| open($id, include_bytes!(concat!("../icons/", $id, ".gz"))))),*];
    };
}
sets! {
    "aws", "AWS services";
    "azure", "Azure services";
    "gcp", "Google Cloud services";
    "logo", "Products, languages and companies";
    "general", "Simple lines in the color of the theme: user, server, database, mail";
}
fn open(set: &'static str, packed: &[u8]) -> (Vec<Icon>, HashMap<String, usize>) {
    let mut text = String::new();
    GzDecoder::new(packed).read_to_string(&mut text).expect("our own file");
    // It stays until the end of the program.
    let text: &'static str = text.leak();
    let icons: Vec<Icon> = text
        .lines()
        .filter_map(|l| {
            let mut l = l.split('\t');
            Some(Icon { set, name: l.next()?, view: l.next()?, body: l.next()? })
        })
        .collect();
    let names = icons.iter().enumerate().map(|(i, x)| (plain(x.name), i)).collect();
    (icons, names)
}
/// "DynamoDB", "dynamo-db" and "dynamo_db" are the same.
fn plain(name: &str) -> String {
    name.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}

/// What people call them, and their name in the set.
const OTHER: &[(&str, &str, &str)] = &[
    ("aws", "alb", "elastic-load-balancing"),
    ("aws", "cdk", "cloud-development-kit"),
    ("aws", "cli", "command-line-interface"),
    ("aws", "acm", "certificate-manager"),
    ("aws", "dms", "database-migration-service"),
    ("aws", "ebs", "elastic-block-store"),
    ("aws", "ecr", "elastic-container-registry"),
    ("aws", "ecs", "elastic-container-service"),
    ("aws", "eks", "elastic-kubernetes-service"),
    ("aws", "elb", "elastic-load-balancing"),
    ("aws", "firehose", "kinesis-firehose"),
    ("aws", "glacier", "simple-storage-service-glacier"),
    ("aws", "iam", "identity-and-access-management"),
    ("aws", "kms", "key-management-service"),
    ("aws", "msk", "managed-streaming-for-apache-kafka"),
    ("aws", "mwaa", "managed-workflows-for-apache-airflow"),
    ("aws", "nlb", "elastic-load-balancing"),
    ("aws", "opensearch", "open-search-service"),
    ("aws", "qldb", "quantum-ledger-database"),
    ("aws", "s3", "simple-storage-service"),
    ("aws", "ses", "simple-email-service"),
    ("aws", "sns", "simple-notification-service"),
    ("aws", "sqs", "simple-queue-service"),
    ("aws", "ssm", "systems-manager"),
    ("aws", "vpc", "virtual-private-cloud"),
    ("azure", "acr", "container-registries"),
    ("azure", "aks", "kubernetes-services"),
    ("azure", "api-management", "api-management-services"),
    ("azure", "blob-storage", "blob-block"),
    ("azure", "cdn", "cdn-profiles"),
    ("azure", "container-apps", "worker-container-app"),
    ("azure", "dns", "dns-zones"),
    ("azure", "front-door", "front-door-and-cdn-profiles"),
    ("azure", "mysql", "database-my-sql-server"),
    ("azure", "nsg", "network-security-groups"),
    ("azure", "postgresql", "database-postgre-sql-server"),
    ("azure", "redis", "cache-redis"),
    ("azure", "vm", "virtual-machine"),
    ("azure", "vmss", "vm-scale-sets"),
    ("azure", "vnet", "virtual-networks"),
    ("azure", "waf", "web-application-firewall-policies-waf"),
    ("gcp", "cdn", "cloud-cdn"),
    ("gcp", "dns", "cloud-dns"),
    ("gcp", "gce", "compute-engine"),
    ("gcp", "gcs", "cloud-storage"),
    ("gcp", "gke", "google-kubernetes-engine"),
    ("gcp", "iam", "identity-and-access-management"),
    ("gcp", "kms", "key-management-service"),
    ("gcp", "load-balancer", "cloud-load-balancing"),
    ("gcp", "redis", "memorystore"),
    ("gcp", "vertex-ai", "vertexai"),
    ("gcp", "vpc", "virtual-private-cloud"),
    ("logo", "azure", "microsoft-azure"),
    ("logo", "gcp", "google-cloud"),
    ("logo", "golang", "go"),
    ("logo", "k8s", "kubernetes"),
    ("logo", "node", "nodejs"),
    ("logo", "postgres", "postgresql"),
    ("logo", "spark", "apache-spark"),
    ("general", "group", "users"),
    ("general", "phone", "device-mobile"),
    ("general", "web", "world"),
];

/// By its id, e.g. `aws/lambda`. Large letters and hyphens do not matter, and `azure/functions` finds `azure/function-apps`.
pub fn find(id: &str) -> Option<&'static Icon> {
    let (set, name) = id.trim().split_once('/')?;
    let set = plain(set);
    let at = SETS.iter().position(|s| s.0 == set)?;
    let (icons, names) = &*ALL[at];
    let name = plain(name);
    let without = ["amazon", "googlecloud", "google", &set].iter().find_map(|p| name.strip_prefix(p)).unwrap_or(&name).to_string();
    for n in [&name, &without] {
        let other = OTHER.iter().find(|o| o.0 == set && plain(o.1) == *n).map(|o| plain(o.2));
        let kinds = [other.unwrap_or_else(|| n.clone()), format!("{n}s"), n.trim_end_matches('s').to_string(), format!("cloud{n}"), format!("{n}service"), format!("{n}services"), format!("{}apps", n.trim_end_matches('s'))];
        if let Some(i) = kinds.iter().find_map(|k| names.get(k)) {
            return Some(&icons[*i]);
        }
    }
    None
}

/// The icons that fit these words best, e.g. "azure queue". Without words the first ones.
pub fn search(words: &str, most: usize) -> Vec<&'static Icon> {
    let words: Vec<String> = words.split(|c: char| !c.is_alphanumeric()).map(plain).filter(|w| !w.is_empty()).collect();
    let mut found = vec![];
    for all in &ALL {
        for i in &all.0 {
            let name = plain(i.name);
            let other = || OTHER.iter().filter(|o| o.0 == i.set && o.2 == i.name).map(|o| plain(o.1));
            let mut points = 0;
            let fits = words.iter().all(|w| {
                let p = if name == *w || other().any(|o| o == *w) {
                    0
                } else if i.set == w {
                    1
                } else if i.name.split('-').any(|part| part == w) {
                    2
                } else if name.starts_with(w.as_str()) {
                    3
                } else if name.contains(w.as_str()) {
                    4
                } else {
                    return false;
                };
                points += p;
                true
            });
            if fits {
                found.push((points, i.name.len(), i));
            }
        }
    }
    found.sort_by_key(|f| (f.0, f.1));
    found.into_iter().take(most).map(|f| f.2).collect()
}
/// For an error: what could have been meant. If possible of the same set, and a rare word like "cosmos" says more than "database".
pub(crate) fn near(id: &str) -> Vec<String> {
    let (set, name) = id.split_once('/').unwrap_or(("", id));
    let all: Vec<(String, &Icon)> = ALL.iter().flat_map(|all| &all.0).map(|i| (plain(i.name), i)).collect();
    let mut points = vec![0.0; all.len()];
    for w in name.split(|c: char| !c.is_alphanumeric()).map(plain).filter(|w| w.len() > 1) {
        let with: Vec<usize> = (0..all.len()).filter(|i| all[*i].0.contains(&w)).collect();
        with.iter().for_each(|i| points[*i] += 1.0 / with.len() as f64);
    }
    let mut found: Vec<usize> = (0..all.len()).filter(|i| points[*i] > 0.0).collect();
    found.sort_by(|a, b| {
        let other = |i: usize| all[i].1.set != set;
        other(*a).cmp(&other(*b)).then(points[*b].total_cmp(&points[*a])).then(all[*a].0.len().cmp(&all[*b].0.len()))
    });
    found.into_iter().take(5).map(|i| all[i].1.id()).collect()
}
