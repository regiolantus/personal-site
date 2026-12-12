// photo gallery: lazy reveal and click-to-enlarge lightbox idk i stole it from some online example gallery
// bundled by astro into photos page
import $ from "jquery";

$(function () {
    $(".img-wrapper").each(function () {
        const $wrapper = $(this);
        $wrapper.wrap("<div class='img-container'></div>");
        const $img = $wrapper.find("img");
        const imgSrc = $img.attr("src");
        $wrapper.css("background-image", "url(" + imgSrc + ")");

        const reveal = function (): void {
            $wrapper.addClass("loaded");
        };

        const img = $img[0] as HTMLImageElement | undefined;
        if (img?.complete) {
            reveal();
        } else {
            $img.one("load", reveal);
        }
    });

    $(".gallery").each(function () {
        $("<div class='gallery-scrim'></div>").prependTo(this);
    });

    $(".trip-title.collapsed").next(".gallery").hide();

    $(".trip-title").on("click", function () {
        $(this).toggleClass("collapsed");
        $(this).next(".gallery").slideToggle(300);
    });

    $(".img-container").on("click", function () {
        const $container = $(this);
        const w = $container.outerWidth() ?? 0;
        const h = $container.outerHeight() ?? 0;
        const { left: x, top: y } = $container.position();

        $(".active").not($container).remove();
        const caption = $container.find("img").attr("alt");
        const copy = $container.clone();
        copy.insertAfter($container).height(h).width(w)
            .css({ top: y - 8, left: x - 8 })
            .addClass("active");

        $container.closest(".gallery").addClass("dimmed");

        if (caption) {
            $("<div class='caption'></div>").text(caption).appendTo(copy);
        }

        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                copy.addClass("positioned");
            });
        });
    });
});

$(document).on("click", ".img-container.active", function () {
    const copy = $(this);
    copy.closest(".gallery").removeClass("dimmed");
    copy.removeClass("positioned active").addClass("postactive");
    setTimeout(function () {
        copy.remove();
    }, 500);
});
