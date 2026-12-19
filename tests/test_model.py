import torch

from saat72.damage.augment import augment
from saat72.damage.model import SiameseDamageNet


def test_augment_keeps_shape_range_and_mask_values():
    x = torch.rand(16, 7, 96, 96)
    x[:, 6] = (x[:, 6] > 0.5).float()
    a = augment(x, max_shift=8)
    assert a.shape == x.shape and a.min() >= 0 and a.max() <= 1
    assert set(a[:, 6].unique().tolist()) <= {0.0, 1.0}  # maske kaydırılmaz, ikili kalır


def test_shift_moves_only_post_image():
    x = torch.zeros(1, 7, 32, 32)
    x[:, :, 10:20, 10:20] = 1
    torch.manual_seed(0)
    a = augment(x, max_shift=4, jitter=0)
    # öncesi ve maske, sonrası ile aynı döndürme/çevirmeyi alır; sadece sonrası kayar
    assert torch.equal(a[:, 0], a[:, 6])


def test_model_forward_cpu():
    m = SiameseDamageNet(pretrained=False).eval()
    with torch.no_grad():
        out = m(torch.rand(2, 7, 96, 96))
    assert out.shape == (2, 4)


def test_mask_shift_and_blur_keep_mask_binary_and_shape():
    x = torch.rand(32, 7, 96, 96)
    x[:, 6] = 0
    x[:, 6, 40:56, 40:56] = 1
    a = augment(x, max_shift=0, jitter=0, mask_shift=12, blur_post=1.0, blur_pre=1.0)
    assert a.shape == x.shape
    assert set(a[:, 6].unique().tolist()) <= {0.0, 1.0}
    # maske artık her örnekte aynı yerde değil
    assert not torch.equal(a[0, 6], a[1, 6]) or not torch.equal(a[1, 6], a[2, 6])
