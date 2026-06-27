using System;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using GPExtractor;
using ImageRenderer;

namespace Gp2Png;

internal static class Program
{
    private static readonly NationColorOffset[] NationColors =
    {
        NationColorOffset.Blue,
        NationColorOffset.Red,
        NationColorOffset.Green,
        NationColorOffset.Purple,
        NationColorOffset.Orange,
        NationColorOffset.Gray,
    };

    private static int Main(string[] args)
    {
        string gpDir = null;
        string outDir = null;
        string palettePath = null;
        string nation = "blue";
        int frame = 0;

        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--gp-dir" when i + 1 < args.Length:
                    gpDir = Path.GetFullPath(args[++i]);
                    break;
                case "--out" when i + 1 < args.Length:
                    outDir = Path.GetFullPath(args[++i]);
                    break;
                case "--palette" when i + 1 < args.Length:
                    palettePath = Path.GetFullPath(args[++i]);
                    break;
                case "--nation" when i + 1 < args.Length:
                    nation = args[++i].ToLowerInvariant();
                    break;
                case "--frame" when i + 1 < args.Length:
                    frame = int.Parse(args[++i]);
                    break;
                case "--help":
                case "-h":
                    PrintHelp();
                    return 0;
            }
        }

        if (string.IsNullOrEmpty(gpDir) || string.IsNullOrEmpty(outDir))
        {
            PrintHelp();
            return 1;
        }

        if (!Directory.Exists(gpDir))
        {
            Console.Error.WriteLine($"GP folder not found: {gpDir}");
            return 1;
        }

        if (string.IsNullOrEmpty(palettePath))
        {
            palettePath = Path.Combine(AppContext.BaseDirectory, "palette", "agew_1.pal");
        }

        if (!File.Exists(palettePath))
        {
            Console.Error.WriteLine($"Palette not found: {palettePath}");
            Console.Error.WriteLine("Pass --palette path to 0\\AGEW_1.PAL from extracted GSC.");
            return 1;
        }

        Directory.CreateDirectory(outDir);

        var nationColor = nation switch
        {
            "red" => NationColorOffset.Red,
            "green" => NationColorOffset.Green,
            "purple" => NationColorOffset.Purple,
            "orange" => NationColorOffset.Orange,
            "gray" => NationColorOffset.Gray,
            _ => NationColorOffset.Blue,
        };

        var gpFiles = Directory.GetFiles(gpDir, "*.gp", SearchOption.AllDirectories);
        var extractor = new Extractor();
        var rawParser = new RawParser();
        var renderer = new BitmapRenderer();
        var paletteBytes = File.ReadAllBytes(palettePath);
        var colorCollection = rawParser.GetColorCollectionFromPalleteFile(paletteBytes);

        int ok = 0;
        int fail = 0;

        foreach (var gpFile in gpFiles)
        {
            try
            {
                var rel = Path.GetRelativePath(gpDir, gpFile);
                var baseName = Path.GetFileNameWithoutExtension(gpFile);
                var destDir = Path.Combine(outDir, Path.GetDirectoryName(rel) ?? string.Empty);
                Directory.CreateDirectory(destDir);

                var imagePaletteBytes = extractor.GetPaletteBytes(gpFile);
                var extractResult = extractor.GetImagesFromOutput(gpFile).ToList();
                var imagePaletteColors = ImageGenerator.OffsetsToColors(imagePaletteBytes, colorCollection);

                var imageIndex = Math.Min(frame, Math.Max(0, extractResult.Count - 1));
                using var bitmap = new Runner().Run(
                    extractResult,
                    nationColor,
                    imageIndex,
                    rawParser,
                    renderer,
                    imagePaletteColors,
                    colorCollection);

                var dest = Path.Combine(destDir, baseName + ".png");
                bitmap.Save(dest, ImageFormat.Png);
                ok++;
                if (ok % 50 == 0) Console.WriteLine($"Converted {ok}/{gpFiles.Length}...");
            }
            catch (Exception ex)
            {
                fail++;
                Console.Error.WriteLine($"FAIL {gpFile}: {ex.Message}");
            }
        }

        Console.WriteLine($"Done. OK={ok}, FAIL={fail}, total={gpFiles.Length}");
        return fail > 0 && ok == 0 ? 1 : 0;
    }

    private static void PrintHelp()
    {
        Console.WriteLine(@"gp2png — batch convert Cossacks .gp sprites to PNG

Usage:
  gp2png --gp-dir <folder> --out <png-folder> [--palette <agew_1.pal>] [--nation blue|red] [--frame 0]

Example:
  gp2png --gp-dir extracted/gp --out png/blue --palette extracted/0+AGEW_1.PAL --nation blue
");
    }
}
